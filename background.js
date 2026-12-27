/* Media Grab — background.js (event page, MV3)
 * Перехват сетевых медиа-запросов (webRequest), сбор DOM-медиа от content script,
 * бейдж, скачивание прямых файлов и HLS-потоков (сегменты → AES-128 → Blob).
 * Состояние — в памяти + зеркало в storage.session (ключ tabMedia).
 */
(function () {
  'use strict';

  const MG = globalThis.MG;
  if (!MG || typeof browser === 'undefined' || !browser || !browser.runtime) return;

  const MAX_NET_PER_TAB = 300;       // сколько сетевых кандидатов помним на вкладку
  const MAX_FRAMES = 16;             // сколько фреймов помним на вкладку
  const MAX_ITEMS_PER_FRAME = 400;
  const TASK_TTL_MS = 30 * 60 * 1000;
  const STAT_TTL_MS = 5 * 60 * 1000;
  const HLS_PARALLEL = 3;            // сегментов одновременно
  const HLS_RETRIES = 2;             // повторов на сегмент
  const HLS_RETRY_PAUSE_MS = 400;
  const HLS_SEGMENT_TIMEOUT_MS = 30000;
  const HLS_MAX_BYTES = 500 * 1024 * 1024; // 500 МБ: больше в памяти не склеиваем
  const BLOB_REVOKE_MS = 120000;
  const PERSIST_DEBOUNCE_MS = 500;
  const BADGE_DEBOUNCE_MS = 500;
  // Что из tabMedia попадает в storage.session (чтобы не упереться в квоту)
  const PERSIST_NET_LIMIT = 150;
  const PERSIST_FRAMES_LIMIT = 4;
  const PERSIST_ITEMS_PER_FRAME = 100;
  const SESSION_STATE_KEY = 'mgState'; // задачи + ожидающие уведомления загрузки

  const tabMedia = new Map();        // tabId → { net: Map<url,item>, frames: Map<frameUrl,{items,title,frameId,ts}>, url, title }
  const tasks = new Map();           // taskId → task
  const statCache = new Map();       // url → { ts, data }
  const downloadWatch = new Map();   // downloadId → { taskId?, key?, filename, blobUrl?, revokeTimer?, notify, kind, tabId, startedAt }
  const badgeTimers = new Map();     // tabId → timer
  let settingsCache = Object.assign({}, MG.DEFAULTS);
  let persistTimer = null;

  // ── Мелкие утилиты ───────────────────────────────────────────────────────

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function userError(text) {
    const e = new Error(text);
    e.userText = text;
    return e;
  }

  function numOrNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  function cleanMime(v) {
    if (typeof v !== 'string') return '';
    return v.split(';')[0].trim().toLowerCase();
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./i, '');
    } catch (e) {
      return '';
    }
  }

  function baseName(path) {
    if (typeof path !== 'string') return '';
    const parts = path.split(/[\\/]/);
    return parts[parts.length - 1] || '';
  }

  function httpErrorText(status) {
    if (status === 401 || status === 403) return MG.ERRORS.http403;
    if (status === 404 || status === 410) return MG.ERRORS.http404;
    return null;
  }

  function downloadErrorText(e) {
    const msg = String((e && e.message) || e || '').toLowerCase();
    if (msg.indexOf('cancel') >= 0 || msg.indexOf('отмен') >= 0) return 'Загрузка отменена.';
    if (msg.indexOf('not permitted') >= 0 || msg.indexOf('permission') >= 0) return MG.ERRORS.http403;
    return MG.ERRORS.net;
  }

  /** Путь сохранения: папка из настроек (очищенная) + имя файла. */
  function buildPath(folder, name) {
    const f = MG.sanitizeFolder(folder);
    const n = MG.sanitizeFilename(name, 150) || 'file';
    return f ? f + '/' + n : n;
  }

  /**
   * tabId из сообщения popup: только настоящее число (Number(null) === 0 — не подходит).
   * Если в сообщении числа нет — берём вкладку отправителя, иначе -1.
   */
  function tabIdFromMessage(msg, sender) {
    const raw = msg && typeof msg === 'object' ? msg.tabId : undefined;
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
    const st = sender && sender.tab ? sender.tab.id : undefined;
    if (typeof st === 'number' && Number.isFinite(st) && st >= 0) return st;
    return -1;
  }

  // ── Состояние вкладок ────────────────────────────────────────────────────

  function getTab(tabId) {
    let t = tabMedia.get(tabId);
    if (!t) {
      t = { net: new Map(), frames: new Map(), url: '', title: '' };
      tabMedia.set(tabId, t);
    }
    return t;
  }

  function trimNet(t) {
    while (t.net.size > MAX_NET_PER_TAB) {
      const oldest = t.net.keys().next().value;
      t.net.delete(oldest);
    }
  }

  function resetTab(tabId, url) {
    const t = getTab(tabId);
    t.net.clear();
    t.frames.clear();
    if (typeof url === 'string') t.url = url;
    t.title = '';
    scheduleBadge(tabId);
    schedulePersist();
  }

  function schedulePersist() {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistNow();
    }, PERSIST_DEBOUNCE_MS);
  }

  function sessionWrite(payload) {
    try {
      const p = browser.storage.session.set(payload);
      return p && typeof p.then === 'function' ? p : Promise.resolve();
    } catch (e) {
      return Promise.reject(e);
    }
  }

  /** Задачи и ожидающие уведомления загрузки → плоский вид для storage.session. */
  function serializeTasks() {
    const taskList = [];
    for (const task of tasks.values()) {
      const t = {
        id: task.id,
        tabId: task.tabId,
        title: task.title || '',
        quality: task.quality || '',
        state: task.state || 'error',
        percent: task.percent || 0,
        loaded: task.loaded || 0,
        total: task.total || 0,
        filename: task.filename || '',
        key: task.key || '',
        startedAt: task.startedAt || 0,
        finishedAt: task.finishedAt || 0,
        error: task.error || ''
      };
      if (task.downloadId !== undefined && task.downloadId !== null) t.downloadId = task.downloadId;
      taskList.push(t);
    }
    const watchList = [];
    for (const pair of downloadWatch) {
      const rec = pair[1] || {};
      watchList.push({
        downloadId: pair[0],
        taskId: rec.taskId || '',
        key: rec.key || '',
        filename: rec.filename || '',
        kind: rec.kind || 'direct',
        tabId: Number.isFinite(rec.tabId) ? rec.tabId : -1,
        notify: rec.notify !== false,
        startedAt: rec.startedAt || 0
      });
    }
    return { tasks: taskList, watch: watchList };
  }

  function persistNow() {
    try {
      if (!browser.storage || !browser.storage.session) return;
      const data = {};
      for (const pair of tabMedia) {
        const tabId = pair[0];
        const t = pair[1];
        const net = Array.from(t.net.values());
        const frames = Array.from(t.frames.entries());
        if (!net.length && !frames.length) continue;
        // сохраняем не всё: только последние сетевые записи и несколько последних фреймов
        const slimFrames = frames.slice(-PERSIST_FRAMES_LIMIT).map((fr) => [fr[0], {
          items: (fr[1].items || []).slice(0, PERSIST_ITEMS_PER_FRAME),
          title: fr[1].title || '',
          frameId: fr[1].frameId || 0,
          ts: fr[1].ts || 0
        }]);
        data[tabId] = { net: net.slice(-PERSIST_NET_LIMIT), frames: slimFrames, url: t.url, title: t.title };
      }
      const state = serializeTasks();
      sessionWrite({ tabMedia: data, [SESSION_STATE_KEY]: state }).catch((err) => {
        // квота storage.session кончилась — не молчим, пишем в консоль и пробуем сокращённый вариант
        console.warn('[Media Grab] storage.session: не удалось сохранить состояние:', (err && err.message) || err);
        const small = {};
        for (const key of Object.keys(data)) {
          small[key] = { net: (data[key].net || []).slice(-40), frames: [], url: data[key].url, title: data[key].title };
        }
        sessionWrite({ tabMedia: small, [SESSION_STATE_KEY]: state }).catch((err2) => {
          console.warn('[Media Grab] storage.session: не удалось сохранить даже сокращённое состояние:', (err2 && err2.message) || err2);
        });
      });
    } catch (e) {
      console.warn('[Media Grab] storage.session: сохранение состояния не удалось:', (e && e.message) || e);
    }
  }

  function restoreTabs(saved) {
    if (!saved || typeof saved !== 'object') return;
    for (const key of Object.keys(saved)) {
      const tabId = Number(key);
      if (!Number.isFinite(tabId)) continue;
      const src = saved[key] || {};
      const t = getTab(tabId);
      if (Array.isArray(src.net)) {
        for (const it of src.net) {
          if (it && typeof it.url === 'string') t.net.set(MG.normalizeUrl(it.url), it);
        }
      }
      if (Array.isArray(src.frames)) {
        for (const pair of src.frames) {
          if (!Array.isArray(pair) || pair.length < 2) continue;
          const frameUrl = String(pair[0] || '');
          const f = pair[1] || {};
          t.frames.set(frameUrl, {
            items: Array.isArray(f.items) ? f.items : [],
            title: typeof f.title === 'string' ? f.title : '',
            frameId: Number.isFinite(f.frameId) ? f.frameId : 0,
            ts: Number.isFinite(f.ts) ? f.ts : 0
          });
        }
      }
      t.url = typeof src.url === 'string' ? src.url : '';
      t.title = typeof src.title === 'string' ? src.title : '';
      scheduleBadge(tabId);
    }
  }

  /** Восстановление задач и наблюдения за загрузками после выгрузки event page. */
  function restoreTasks(saved) {
    if (!saved || typeof saved !== 'object') return;
    const now = Date.now();
    if (Array.isArray(saved.tasks)) {
      for (const t of saved.tasks) {
        if (!t || typeof t.id !== 'string' || !t.id) continue;
        const startedAt = Number.isFinite(Number(t.startedAt)) ? Number(t.startedAt) : now;
        if (now - startedAt > TASK_TTL_MS) continue; // просроченные не тянем
        const wasRunning = t.state !== 'done' && t.state !== 'error';
        const task = {
          id: t.id,
          tabId: Number.isFinite(Number(t.tabId)) ? Number(t.tabId) : -1,
          title: typeof t.title === 'string' ? t.title : '',
          quality: typeof t.quality === 'string' ? t.quality : '',
          state: wasRunning ? 'error' : t.state,
          percent: Number.isFinite(Number(t.percent)) ? Number(t.percent) : 0,
          loaded: Number.isFinite(Number(t.loaded)) ? Number(t.loaded) : 0,
          total: Number.isFinite(Number(t.total)) ? Number(t.total) : 0,
          startedAt: startedAt,
          finishedAt: Number.isFinite(Number(t.finishedAt)) ? Number(t.finishedAt) : 0,
          filename: typeof t.filename === 'string' ? t.filename : '',
          key: typeof t.key === 'string' ? t.key : ''
        };
        if (t.downloadId !== undefined && t.downloadId !== null) task.downloadId = t.downloadId;
        if (wasRunning) {
          // фоновая страница была выгружена посреди загрузки — задача прервалась
          task.error = MG.ERRORS.interrupted;
          task.finishedAt = now;
        } else if (typeof t.error === 'string' && t.error) {
          task.error = t.error;
        }
        tasks.set(task.id, task);
      }
    }
    if (Array.isArray(saved.watch)) {
      for (const w of saved.watch) {
        if (!w || w.downloadId === undefined || w.downloadId === null) continue;
        if (downloadWatch.has(w.downloadId)) continue;
        const rec = {
          filename: typeof w.filename === 'string' ? w.filename : '',
          notify: w.notify !== false,
          kind: typeof w.kind === 'string' ? w.kind : 'direct',
          tabId: Number.isFinite(Number(w.tabId)) ? Number(w.tabId) : -1,
          startedAt: Number.isFinite(Number(w.startedAt)) ? Number(w.startedAt) : now
        };
        if (typeof w.taskId === 'string' && w.taskId) rec.taskId = w.taskId;
        if (typeof w.key === 'string' && w.key) rec.key = w.key;
        downloadWatch.set(w.downloadId, rec);
      }
    }
  }

  /**
   * После восстановления один раз проверяем сохранённые downloadId: пока event page
   * была выгружена, загрузка могла завершиться (или прерваться) без нашего onChanged.
   */
  async function verifyRestoredWatches() {
    const ids = Array.from(downloadWatch.keys());
    for (const id of ids) {
      const rec = downloadWatch.get(id);
      if (!rec) continue;
      let item = null;
      let failed = false;
      try {
        const found = await browser.downloads.search({ id: id });
        item = Array.isArray(found) ? found[0] : null;
      } catch (e) {
        failed = true;
      }
      if (failed) continue;
      if (!item) {
        // загрузки уже нет в истории — просто перестаём за ней следить
        downloadWatch.delete(id);
        if (rec.taskId) {
          const task = tasks.get(rec.taskId);
          if (task && task.state === 'running') {
            task.state = 'done';
            task.percent = 100;
            task.finishedAt = Date.now();
          }
        }
        continue;
      }
      if (item.state === 'complete') {
        finishDownload(id, rec, null);
      } else if (item.state === 'interrupted') {
        finishDownload(id, rec, downloadErrorText({ message: item.error || '' }));
      }
      // in_progress — ждём downloads.onChanged
    }
  }

  function loadSettings() {
    try {
      return Promise.resolve(browser.storage.local.get('settings')).then((res) => {
        settingsCache = MG.normalizeSettings(res && res.settings);
        return settingsCache;
      }).catch(() => settingsCache);
    } catch (e) {
      return Promise.resolve(settingsCache);
    }
  }

  // Восстановление после выгрузки event page: storage.session (вкладки, задачи, загрузки), потом настройки
  const ready = (async () => {
    try {
      if (browser.storage && browser.storage.session) {
        const got = await browser.storage.session.get(['tabMedia', SESSION_STATE_KEY]);
        if (got && got.tabMedia) restoreTabs(got.tabMedia);
        if (got && got[SESSION_STATE_KEY]) restoreTasks(got[SESSION_STATE_KEY]);
      }
    } catch (e) { /* без session работаем только в памяти */ }
    await loadSettings();
    refreshAllBadges();
    try {
      await verifyRestoredWatches();
    } catch (e) { /* проверка статусов не критична */ }
  })().catch(() => {});

  function schedule(fn) {
    ready.then(fn).catch(() => {});
  }

  // ── Бейдж ────────────────────────────────────────────────────────────────

  function countTabItems(tabId) {
    const t = tabMedia.get(tabId);
    if (!t) return 0;
    const dom = [];
    for (const f of t.frames.values()) {
      for (const it of f.items) dom.push(it);
    }
    const net = Array.from(t.net.values());
    try {
      return MG.mergeItems(dom, net, settingsCache).length;
    } catch (e) {
      return 0;
    }
  }

  function scheduleBadge(tabId) {
    if (typeof tabId !== 'number' || tabId < 0) return;
    if (badgeTimers.has(tabId)) return;
    badgeTimers.set(tabId, setTimeout(() => {
      badgeTimers.delete(tabId);
      updateBadge(tabId);
    }, BADGE_DEBOUNCE_MS));
  }

  function updateBadge(tabId) {
    if (typeof tabId !== 'number' || tabId < 0) return;
    let text = '';
    try {
      const n = countTabItems(tabId);
      text = n > 0 ? (n > 999 ? '999+' : String(n)) : '';
    } catch (e) {
      text = '';
    }
    try {
      const p1 = browser.action.setBadgeBackgroundColor({ tabId: tabId, color: '#39FF14' });
      if (p1 && typeof p1.catch === 'function') p1.catch(() => {});
    } catch (e) { /* вкладка могла закрыться */ }
    try {
      if (typeof browser.action.setBadgeTextColor === 'function') {
        const p2 = browser.action.setBadgeTextColor({ tabId: tabId, color: '#000000' });
        if (p2 && typeof p2.catch === 'function') p2.catch(() => {});
      }
    } catch (e) { /* API есть не во всех версиях */ }
    try {
      const p3 = browser.action.setBadgeText({ tabId: tabId, text: text });
      if (p3 && typeof p3.catch === 'function') p3.catch(() => {});
    } catch (e) { /* вкладка могла закрыться */ }
  }

  function refreshAllBadges() {
    for (const tabId of tabMedia.keys()) scheduleBadge(tabId);
  }

  // ── Перехват сетевых запросов ────────────────────────────────────────────

  function onBeforeRequest(details) {
    try {
      if (!details) return;
      const tabId = details.tabId;
      if (typeof tabId !== 'number' || tabId < 0) return; // фоновые запросы без вкладки не нужны

      if (details.type === 'main_frame') {
        // новая страница — старые данные вкладки сбрасываем
        schedule(() => resetTab(tabId, details.url || ''));
        return;
      }

      const url = details.url;
      const info = MG.classifyUrl(url);
      if (!info) return; // кандидата без расширения попробуем поймать по content-type в onHeadersReceived

      const key = MG.normalizeUrl(url);
      schedule(() => {
        const t = getTab(tabId);
        let cand = t.net.get(key);
        if (!cand) {
          cand = { url: key, kind: info.kind, source: 'network', pending: false, ts: Date.now() };
          t.net.set(key, cand);
          trimNet(t);
        } else {
          cand.ts = Date.now();
        }
        scheduleBadge(tabId);
        schedulePersist();
      });
    } catch (e) { /* ignore */ }
  }

  function onHeadersReceived(details) {
    try {
      if (!details) return;
      const tabId = details.tabId;
      if (typeof tabId !== 'number' || tabId < 0) return;
      if (details.type === 'main_frame') return;

      const url = details.url;
      const key = MG.normalizeUrl(url);
      // Разбор заголовков — чистая функция из shared (см. MG.candidateFromHeaders)
      const parsed = MG.candidateFromHeaders(url, details.responseHeaders);
      if (!parsed || parsed.action === 'skip') return;

      if (parsed.action === 'ignore') {
        // html/json/js/css/шрифт — точно не медиа, кандидата убираем
        schedule(() => {
          const t = tabMedia.get(tabId);
          if (t && t.net.has(key)) {
            t.net.delete(key);
            scheduleBadge(tabId);
            schedulePersist();
          }
        });
        return;
      }

      const info = parsed.candidate;
      schedule(() => {
        const t = getTab(tabId);
        let cand = t.net.get(key);
        if (!cand) {
          cand = { url: key, kind: info.kind, source: 'network', pending: !!info.pending, ts: Date.now() };
          t.net.set(key, cand);
          trimNet(t);
        }
        if (info.mimeKind) {
          cand.kind = info.mimeKind;
          cand.mime = info.mime;
        }
        if (info.sizeBytes !== null && info.sizeBytes !== undefined) cand.sizeBytes = info.sizeBytes;
        if (info.name) cand.name = info.name;
        if (!cand.quality && info.quality) cand.quality = info.quality;
        cand.pending = !!info.pending;
        cand.ts = Date.now();
        scheduleBadge(tabId);
        schedulePersist();
      });
    } catch (e) { /* ignore */ }
  }

  // ── Сообщения от content script и popup ──────────────────────────────────

  function onFrameMedia(msg, sender) {
    const tab = sender && sender.tab;
    if (!tab || typeof tab.id !== 'number' || tab.id < 0) return { ok: false, error: 'no-tab' };
    const tabId = tab.id;
    const t = getTab(tabId);
    const frameUrl = typeof msg.frameUrl === 'string' && msg.frameUrl ? msg.frameUrl : (sender.url || 'about:blank');

    const rawItems = Array.isArray(msg.items) ? msg.items : [];
    const items = [];
    for (const it of rawItems.slice(0, MAX_ITEMS_PER_FRAME)) {
      if (!it || typeof it.url !== 'string' || !it.url) continue;
      const copy = Object.assign({}, it);
      if (!copy.kind) {
        const info = MG.classifyUrl(copy.url);
        if (info) copy.kind = info.kind;
      }
      if (!copy.kind) continue;
      if (!copy.frameUrl) copy.frameUrl = frameUrl;
      items.push(copy);
    }

    // переставляем фрейм в конец, чтобы при переполнении вытеснялся самый старый
    t.frames.delete(frameUrl);
    t.frames.set(frameUrl, {
      items: items,
      title: typeof msg.title === 'string' ? msg.title.slice(0, 300) : '',
      frameId: typeof sender.frameId === 'number' ? sender.frameId : 0,
      ts: Date.now()
    });
    while (t.frames.size > MAX_FRAMES) {
      const oldest = t.frames.keys().next().value;
      t.frames.delete(oldest);
    }
    if (tab.url) t.url = tab.url;
    const title = typeof msg.title === 'string' ? msg.title : '';
    if (title && !t.title) t.title = title;

    scheduleBadge(tabId);
    schedulePersist();
    return { ok: true, count: items.length };
  }

  function emptyCounts() {
    return { video: 0, audio: 0, image: 0, hls: 0 };
  }

  async function onGetMedia(msg, sender) {
    const tabId = tabIdFromMessage(msg, sender);
    if (tabId < 0) {
      return { ok: true, items: [], pageUrl: '', pageTitle: '', counts: emptyCounts() };
    }
    const t = tabMedia.get(tabId);
    const dom = [];
    let net = [];
    if (t) {
      const frames = Array.from(t.frames.entries()).sort((a, b) => ((a[1].ts || 0) - (b[1].ts || 0)));
      for (const pair of frames) {
        const frameUrl = pair[0];
        for (const it of pair[1].items) {
          const copy = Object.assign({}, it);
          if (!copy.frameUrl) copy.frameUrl = frameUrl;
          dom.push(copy);
        }
      }
      net = Array.from(t.net.values());
    }

    const merged = MG.mergeItems(dom, net, settingsCache);

    let pageUrl = (t && t.url) || '';
    let pageTitle = (t && t.title) || '';
    try {
      const tab = await browser.tabs.get(tabId);
      if (tab) {
        if (tab.url) pageUrl = tab.url;
        if (tab.title) pageTitle = tab.title;
        if (t) {
          if (tab.url) t.url = tab.url;
          if (tab.title) t.title = tab.title;
        }
      }
    } catch (e) { /* вкладка уже закрыта — отдаём, что есть */ }

    const counts = emptyCounts();
    for (const it of merged) {
      if (counts[it.kind] !== undefined) counts[it.kind]++;
    }
    return { ok: true, items: merged, pageUrl: pageUrl, pageTitle: pageTitle, counts: counts };
  }

  // ── Сеть: таймауты, stat-url, probe-stream ───────────────────────────────

  async function fetchWithTimeout(url, options, timeoutMs) {
    const opts = Object.assign({}, options || {});
    const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : 10000;
    if (typeof AbortController === 'undefined') return fetch(url, opts);
    const ctrl = new AbortController();
    opts.signal = ctrl.signal;
    const timer = setTimeout(() => {
      try { ctrl.abort(); } catch (e) { /* уже завершён */ }
    }, ms);
    try {
      return await fetch(url, opts);
    } finally {
      clearTimeout(timer);
    }
  }

  function cacheStat(url, data) {
    statCache.set(url, { ts: Date.now(), data: data });
    while (statCache.size > 500) {
      const oldest = statCache.keys().next().value;
      statCache.delete(oldest);
    }
  }

  async function onStatUrl(msg) {
    const url = typeof (msg && msg.url) === 'string' ? msg.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, sizeBytes: null, mime: '', fileName: '', error: MG.ERRORS.net };
    }
    const cached = statCache.get(url);
    if (cached && Date.now() - cached.ts < STAT_TTL_MS) return cached.data;

    let result;
    try {
      const res = await fetchWithTimeout(url, { method: 'HEAD', credentials: 'include' }, 6000);
      let status = res.status;
      let sizeBytes = numOrNull(res.headers.get('content-length'));
      let mime = cleanMime(res.headers.get('content-type'));
      let fileName = MG.filenameFromDisposition(res.headers.get('content-disposition') || '');

      if (sizeBytes === null || status === 405 || status === 501 || status === 400) {
        // HEAD не дал размера или запрещён — пробуем GET с Range: bytes=0-0
        try {
          const r2 = await fetchWithTimeout(url, { method: 'GET', credentials: 'include', headers: { Range: 'bytes=0-0' } }, 6000);
          status = r2.status;
          const cr = r2.headers.get('content-range') || '';
          const m = /bytes\s+(?:\d+-\d+|\*)\/(\d+)/i.exec(cr);
          if (m) sizeBytes = Number(m[1]) || sizeBytes;
          if (sizeBytes === null && r2.status === 200) {
            // сервер проигнорировал Range и отдал весь файл — размер берём из content-length
            sizeBytes = numOrNull(r2.headers.get('content-length'));
          }
          if (!mime) mime = cleanMime(r2.headers.get('content-type'));
          if (!fileName) fileName = MG.filenameFromDisposition(r2.headers.get('content-disposition') || '');
          try {
            if (r2.body && typeof r2.body.cancel === 'function') r2.body.cancel().catch(() => {});
          } catch (e) { /* тело уже закрыто */ }
        } catch (e) { /* оставляем то, что дал HEAD */ }
      }

      const httpErr = httpErrorText(status);
      if (httpErr) {
        result = { ok: false, sizeBytes: null, mime: mime, fileName: fileName, error: httpErr };
      } else if (status >= 400) {
        result = { ok: false, sizeBytes: null, mime: mime, fileName: fileName, error: MG.ERRORS.net };
      } else {
        result = { ok: true, sizeBytes: sizeBytes, mime: mime, fileName: fileName };
      }
    } catch (e) {
      result = { ok: false, sizeBytes: null, mime: '', fileName: '', error: MG.ERRORS.net };
    }

    if (result.ok || result.error === MG.ERRORS.http403 || result.error === MG.ERRORS.http404) {
      cacheStat(url, result);
    }
    return result;
  }

  async function onProbeStream(msg) {
    const url = typeof (msg && msg.url) === 'string' ? msg.url.trim() : '';
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: MG.ERRORS.net };
    try {
      const res = await fetchWithTimeout(url, { credentials: 'include', cache: 'no-store' }, 10000);
      if (!res.ok) return { ok: false, error: httpErrorText(res.status) || MG.ERRORS.net };
      const text = await res.text();
      const meta = MG.parseM3u8(text, res.url || url);
      if (!meta) return { ok: false, error: MG.ERRORS.playlist };
      if (meta.type === 'media') {
        // список сегментов наружу не отдаём — popup'у он не нужен и большой
        return {
          ok: true,
          meta: {
            type: 'media',
            duration: meta.duration,
            segmentCount: meta.segments.length,
            encrypted: meta.encrypted,
            encryptionMethod: meta.encryptionMethod,
            hasInit: !!meta.initUrl
          }
        };
      }
      return {
        ok: true,
        meta: { type: 'master', variants: meta.variants, audio: meta.audio, hasAudioOnly: meta.hasAudioOnly }
      };
    } catch (e) {
      return { ok: false, error: MG.ERRORS.net };
    }
  }

  // ── Уведомления ──────────────────────────────────────────────────────────

  function notify(title, message) {
    if (!settingsCache.notifications) return;
    try {
      const opts = { type: 'basic', title: title, message: message };
      try { opts.iconUrl = browser.runtime.getURL('icons/icon-96.png'); } catch (e) { /* без иконки */ }
      const p = browser.notifications.create(opts);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (e) { /* уведомления могут быть отключены системой */ }
  }

  // ── Скачивание: имена, прямой файл, blob, HLS ────────────────────────────

  function qualityFromRequest(msg) {
    let q = typeof msg.quality === 'string' ? msg.quality.trim() : '';
    if (q.toLowerCase() === 'best') q = '';
    return q;
  }

  function filenameFor(msg, url, extHint, settings) {
    if (typeof msg.filename === 'string' && msg.filename.trim()) {
      const given = MG.sanitizeFilename(msg.filename, 150);
      if (given) return given;
    }
    const info = MG.classifyUrl(url);
    const ext = extHint || (info ? info.ext : '') || '';
    const rawName = (typeof msg.name === 'string' && msg.name.trim()) ||
      MG.guessNameFromUrl(url) ||
      (typeof msg.pageTitle === 'string' && msg.pageTitle.trim()) ||
      'media';
    const quality = qualityFromRequest(msg) || MG.guessQualityFromUrl(url) || '';
    return MG.buildFilename({
      name: rawName,
      domain: hostOf(url),
      quality: quality,
      ext: ext,
      template: settings.filenameTemplate
    });
  }

  function blobFilename(msg, url, settings) {
    return filenameFor(msg, url, '', settings);
  }

  function releaseBlobUrl(blobUrl) {
    if (!blobUrl) return;
    try { URL.revokeObjectURL(blobUrl); } catch (e) { /* уже отозван */ }
  }

  async function downloadDirect(msg, settings, tabId, key) {
    const url = String(msg.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return { ok: false, error: MG.ERRORS.badUrl };
    const filename = filenameFor(msg, url, '', settings);
    try {
      const downloadId = await browser.downloads.download({
        url: url,
        filename: buildPath(settings.folder, filename),
        conflictAction: 'uniquify',
        saveAs: !!settings.askWhereToSave
      });
      if (downloadId === undefined || downloadId === null) return { ok: false, error: MG.ERRORS.unknown };
      downloadWatch.set(downloadId, {
        filename: filename,
        notify: true,
        kind: 'direct',
        tabId: tabId,
        startedAt: Date.now(),
        key: key || ''
      });
      schedulePersist();
      const res = { ok: true };
      if (key) res.key = key;
      return res;
    } catch (e) {
      return { ok: false, error: downloadErrorText(e) };
    }
  }

  async function downloadBlobItem(msg, tabId, url, settings, key) {
    if (tabId < 0) return { ok: false, error: MG.ERRORS.blobMse };
    const filename = blobFilename(msg, url, settings);

    // ищем фрейм, где этот blob был найден, чтобы не будить остальные фреймы
    let frameId;
    const t = tabMedia.get(tabId);
    if (t) {
      const norm = MG.normalizeUrl(url);
      for (const f of t.frames.values()) {
        if (f.items.some((it) => it && it.isBlob && MG.normalizeUrl(it.url) === norm)) {
          if (typeof f.frameId === 'number') frameId = f.frameId;
          break;
        }
      }
    }

    const message = { type: 'download-blob', url: url, filename: filename };
    let resp = null;
    try {
      resp = frameId !== undefined
        ? await browser.tabs.sendMessage(tabId, message, { frameId: frameId })
        : await browser.tabs.sendMessage(tabId, message);
    } catch (e) {
      resp = null; // «no receiving end» и т. п.
    }
    if (!resp || resp.ok !== true) {
      return { ok: false, error: (resp && typeof resp.error === 'string' && resp.error) || MG.ERRORS.blobMse };
    }
    const res = { ok: true };
    if (key) res.key = key;
    return res;
  }

  async function onDownloadItem(msg, sender) {
    const settings = settingsCache;
    const tabId = tabIdFromMessage(msg, sender);
    const url = typeof (msg && msg.url) === 'string' ? msg.url.trim() : '';
    const kind = typeof (msg && msg.kind) === 'string' ? msg.kind : '';
    // key — идентификатор карточки в popup: по нему он привязывает прогресс к элементу после переоткрытия
    const key = msg && typeof msg.key === 'string' ? msg.key : '';

    if (msg && msg.isBlob) {
      if (!url) return { ok: false, error: MG.ERRORS.blobMse };
      return downloadBlobItem(msg, tabId, url, settings, key);
    }
    if ((msg && typeof msg.hlsPlaylist === 'string' && msg.hlsPlaylist) || kind === 'hls') {
      return startHlsTask(msg, settings, tabId, key);
    }
    if (!url) return { ok: false, error: MG.ERRORS.net };
    return downloadDirect(msg, settings, tabId, key);
  }

  function pruneTasks() {
    const now = Date.now();
    let changed = false;
    for (const pair of tasks) {
      if (now - (pair[1].startedAt || 0) > TASK_TTL_MS) {
        tasks.delete(pair[0]);
        changed = true;
      }
    }
    for (const pair of downloadWatch) {
      const rec = pair[1];
      if (rec.startedAt && now - rec.startedAt > TASK_TTL_MS) {
        downloadWatch.delete(pair[0]);
        changed = true;
      }
    }
    if (changed) schedulePersist();
  }

  function onGetTasks(msg) {
    pruneTasks();
    const rawTab = msg && typeof msg === 'object' ? msg.tabId : undefined;
    const tabId = typeof rawTab === 'number' && Number.isFinite(rawTab) && rawTab >= 0 ? rawTab : null;
    const out = [];
    for (const task of tasks.values()) {
      if (tabId !== null && task.tabId !== tabId) continue;
      const item = {
        id: task.id,
        tabId: task.tabId,
        title: task.title,
        quality: task.quality,
        state: task.state,
        percent: task.percent,
        loaded: task.loaded,
        total: task.total
      };
      if (task.error) item.error = task.error;
      if (task.filename) item.filename = task.filename;
      if (task.key) item.key = task.key;
      out.push(item);
    }
    out.sort((a, b) => {
      const ta = tasks.get(a.id);
      const tb = tasks.get(b.id);
      return ((ta && ta.startedAt) || 0) - ((tb && tb.startedAt) || 0);
    });
    return { ok: true, tasks: out };
  }

  // ── HLS-конвейер ─────────────────────────────────────────────────────────

  function mimeForExt(ext) {
    switch (ext) {
      case 'mp4': return 'video/mp4';
      case 'm4a': return 'audio/mp4';
      case 'ts': return 'video/mp2t';
      case 'aac': return 'audio/aac';
      case 'mp3': return 'audio/mpeg';
      case 'webm': return 'video/webm';
      default: return 'application/octet-stream';
    }
  }

  async function loadPlaylist(url) {
    let res;
    try {
      res = await fetchWithTimeout(url, { credentials: 'include', cache: 'no-store' }, 15000);
    } catch (e) {
      throw userError(MG.ERRORS.net);
    }
    if (!res.ok) {
      throw userError(httpErrorText(res.status) || MG.ERRORS.playlist);
    }
    const text = await res.text();
    return MG.parseM3u8(text, res.url || url);
  }

  async function fetchBinary(url, range) {
    const headers = {};
    const hasRange = !!(range && Number.isFinite(Number(range.offset)) && Number.isFinite(Number(range.length)));
    if (hasRange) {
      headers.Range = 'bytes=' + Number(range.offset) + '-' + (Number(range.offset) + Number(range.length) - 1);
    }
    let res;
    try {
      res = await fetchWithTimeout(url, { credentials: 'include', cache: 'no-store', headers: headers }, HLS_SEGMENT_TIMEOUT_MS);
    } catch (e) {
      throw userError(e && e.name === 'AbortError' ? MG.ERRORS.timeout : MG.ERRORS.net);
    }
    if (!res.ok) {
      throw userError(httpErrorText(res.status) || (MG.ERRORS.net + ' (HTTP ' + res.status + ')'));
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (hasRange) {
      const off = Number(range.offset) || 0;
      const len = Number(range.length) || 0;
      if (res.status !== 206) {
        // Сервер проигнорировал Range и отдал файл целиком — вырезаем нужный кусок сами,
        // иначе в склейку попадёт весь файл (мусор).
        if (!len || buf.length < off + len) throw userError(MG.ERRORS.net);
        return buf.slice(off, off + len);
      }
      if (len && buf.length < len) throw userError(MG.ERRORS.net);
    }
    return buf;
  }

  async function fetchBinaryWithRetry(url, range) {
    let lastErr = null;
    for (let attempt = 0; attempt <= HLS_RETRIES; attempt++) {
      if (attempt > 0) await sleep(HLS_RETRY_PAUSE_MS * attempt);
      try {
        return await fetchBinary(url, range);
      } catch (e) {
        lastErr = e;
        // 4xx повторять бессмысленно
        if (e && e.userText && (e.userText === MG.ERRORS.http403 || e.userText === MG.ERRORS.http404)) throw e;
      }
    }
    throw lastErr || userError(MG.ERRORS.net);
  }

  async function startHlsTask(msg, settings, tabId, key) {
    const playlistUrl = (typeof msg.hlsPlaylist === 'string' && msg.hlsPlaylist) ||
      (typeof msg.url === 'string' ? msg.url : '');
    if (!playlistUrl) return { ok: false, error: MG.ERRORS.playlist };
    pruneTasks();

    const taskId = 'hls-' + MG.uid();
    const titleBase = (typeof msg.pageTitle === 'string' && msg.pageTitle.trim()) ||
      (typeof msg.name === 'string' && msg.name.trim()) ||
      MG.guessNameFromUrl(msg.url || playlistUrl) || 'stream';
    const task = {
      id: taskId,
      tabId: tabId,
      title: titleBase,
      quality: '',
      state: 'running',
      percent: 0,
      loaded: 0,
      total: 0,
      startedAt: Date.now(),
      filename: '',
      key: key || ''
    };
    tasks.set(taskId, task);
    schedulePersist();

    // Качество для выбора варианта: из запроса (если это высота/best), иначе из настроек
    const requested = typeof msg.quality === 'string' ? msg.quality.trim().toLowerCase() : '';
    let pickQuality;
    if (requested === 'best' || requested === '') pickQuality = settings.preferredQuality;
    else if (/^\d{3,4}p?$/.test(requested)) pickQuality = requested;
    else pickQuality = settings.preferredQuality;

    // Загрузку ведём в фоне, popup'у сразу отдаём taskId для прогресс-бара
    runHlsTask(task, {
      playlistUrl: playlistUrl,
      sourceUrl: typeof msg.url === 'string' && msg.url ? msg.url : playlistUrl,
      audioOnly: !!msg.audioOnly,
      quality: pickQuality,
      qualityRequested: requested,
      name: typeof msg.name === 'string' ? msg.name : '',
      pageTitle: typeof msg.pageTitle === 'string' ? msg.pageTitle : '',
      settings: settings
    }).catch(() => {});

    const res = { ok: true, taskId: taskId };
    if (key) res.key = key;
    return res;
  }

  async function runHlsTask(task, opts) {
    const settings = opts.settings || settingsCache;
    const reqQ = typeof opts.qualityRequested === 'string' ? opts.qualityRequested.trim() : '';
    const reqIsHeight = /^\d{3,4}p$/i.test(reqQ);
    try {
      // 1. Плейлист: master → выбираем вариант, media → работаем напрямую
      let variant = null;
      let meta = await loadPlaylist(opts.playlistUrl);
      if (!meta) throw userError(MG.ERRORS.playlist);
      if (meta.type === 'master') {
        // pickHlsVariant вернёт аудиодорожку, только если в master она реально есть;
        // иначе — обычный видео-вариант с type:'video'
        variant = MG.pickHlsVariant(meta, { quality: opts.quality, audioOnly: opts.audioOnly });
        if (!variant) throw userError(MG.ERRORS.playlist);
        const child = await loadPlaylist(variant.url);
        if (!child || child.type !== 'media') throw userError(MG.ERRORS.playlist);
        meta = child;
      }
      // «Только аудио» действует, лишь когда выбранная дорожка действительно аудио (или поток не master)
      const effectiveAudioOnly = !!opts.audioOnly && (!variant || (variant.type === 'audio' && !variant.height));
      task.quality = (variant && variant.height)
        ? variant.height + 'p'
        : (reqIsHeight ? reqQ : (effectiveAudioOnly ? 'аудио' : 'поток'));

      const segs = Array.isArray(meta.segments) ? meta.segments : [];
      if (!segs.length) throw userError(MG.ERRORS.noSegments);
      if (meta.encrypted && meta.encryptionMethod !== 'AES-128') throw userError(MG.ERRORS.drm);
      if (meta.mapSwitches) throw userError(MG.ERRORS.multiInit);

      // 2. Ключи AES-128 (кэшируем промис, чтобы параллельные сегменты не качали ключ дважды)
      const keyCache = new Map();
      const getKey = (uri) => {
        if (!uri) return Promise.reject(userError(MG.ERRORS.encrypted));
        if (keyCache.has(uri)) return keyCache.get(uri);
        const pending = (async () => {
          let res;
          try {
            res = await fetchWithTimeout(uri, { credentials: 'include', cache: 'no-store' }, 15000);
          } catch (e) {
            throw userError(MG.ERRORS.encrypted);
          }
          if (!res.ok) throw userError(MG.ERRORS.encrypted);
          const raw = new Uint8Array(await res.arrayBuffer());
          if (raw.length !== 16) throw userError(MG.ERRORS.encrypted);
          return MG.importAesKey(raw);
        })();
        keyCache.set(uri, pending);
        pending.catch(() => { keyCache.delete(uri); }); // неудачную попытку не кэшируем
        return pending;
      };

      // 3. Оценка полного размера (битрейт × длительность) для прогресса
      const bandwidth = (variant && variant.bandwidth) || 0;
      const totalParts = segs.length + (meta.initUrl ? 1 : 0);
      task.total = (bandwidth && meta.duration) ? Math.floor(bandwidth * meta.duration / 8) : 0;
      task.percent = 0;
      task.loaded = 0;

      const parts = new Array(totalParts);
      let loaded = 0;
      let done = 0;

      const updateProgress = () => {
        task.loaded = loaded;
        let pct;
        if (task.total > 0) pct = Math.round((loaded / task.total) * 100);
        else pct = Math.round((done / totalParts) * 100);
        if (!Number.isFinite(pct) || pct < 0) pct = 0;
        task.percent = Math.min(99, pct); // 100% ставим только после сохранения файла
      };

      const fetchPart = async (seg, index) => {
        let data = await fetchBinaryWithRetry(seg.url, seg.range || null);
        if (seg.key && seg.key.method && seg.key.method !== 'NONE') {
          if (seg.key.method !== 'AES-128') throw userError(MG.ERRORS.drm);
          if (data.length % 16 !== 0) throw userError(MG.ERRORS.encrypted);
          const key = await getKey(seg.key.uri);
          const iv = MG.hexToBytes(seg.key.iv);
          if (!iv || iv.length !== 16) throw userError(MG.ERRORS.encrypted);
          try {
            data = await MG.decryptAes128Cbc(key, iv, data);
          } catch (e) {
            throw userError(MG.ERRORS.encrypted);
          }
        }
        parts[index] = data;
        loaded += data.length;
        done++;
        if (loaded > HLS_MAX_BYTES) throw userError(MG.ERRORS.memory);
        updateProgress();
      };

      // 4. init-сегмент (fMP4) — первым, затем сегменты пачками по HLS_PARALLEL
      let offset = 0;
      if (meta.initUrl) {
        await fetchPart({ url: meta.initUrl, range: null, key: null }, 0);
        offset = 1;
      }
      for (let i = 0; i < segs.length; i += HLS_PARALLEL) {
        const batch = [];
        const end = Math.min(i + HLS_PARALLEL, segs.length);
        for (let j = i; j < end; j++) {
          batch.push(fetchPart(segs[j], offset + j));
        }
        await Promise.all(batch);
      }

      // 5. Склейка в Blob: Blob сам копирует сегменты, промежуточный общий буфер не держим
      //    (иначе пик памяти ≈ 3× от размера потока)
      const sniffExt = MG.sniffSegmentExt(parts[0]);
      const ext = MG.hlsOutputExt(meta, { audioOnly: effectiveAudioOnly, sniff: sniffExt });
      const chunks = [];
      for (let i = 0; i < parts.length; i++) {
        if (parts[i] && parts[i].length) chunks.push(parts[i]);
      }
      let blob;
      try {
        blob = new Blob(chunks, { type: mimeForExt(ext) });
      } catch (e) {
        throw userError(MG.ERRORS.memory);
      } finally {
        // Blob уже скопировал данные — ссылки на сегменты освобождаем
        for (let i = 0; i < parts.length; i++) parts[i] = null;
        chunks.length = 0;
      }
      const blobUrl = URL.createObjectURL(blob);
      try {
        const nameForFile = opts.pageTitle || opts.name || MG.guessNameFromUrl(opts.sourceUrl) || 'stream';
        // Качество в имени: высота варианта (если поток был master), иначе высота из запроса, иначе stream/audio
        const qualityLabel = (variant && variant.height)
          ? variant.height + 'p'
          : (reqIsHeight ? reqQ : (effectiveAudioOnly ? 'audio' : 'stream'));
        const filename = MG.buildFilename({
          name: nameForFile,
          domain: hostOf(opts.sourceUrl),
          quality: qualityLabel,
          ext: ext,
          template: settings.filenameTemplate
        });

        // 6. Отдаём готовый Blob браузеру
        let downloadId;
        try {
          downloadId = await browser.downloads.download({
            url: blobUrl,
            filename: buildPath(settings.folder, filename),
            conflictAction: 'uniquify',
            saveAs: !!settings.askWhereToSave
          });
        } catch (e) {
          throw userError(downloadErrorText(e));
        }
        if (downloadId === undefined || downloadId === null) throw userError(MG.ERRORS.unknown);

        task.percent = 99;
        task.filename = filename;
        task.downloadId = downloadId;
        const revokeTimer = setTimeout(() => {
          releaseBlobUrl(blobUrl);
        }, BLOB_REVOKE_MS);
        downloadWatch.set(downloadId, {
          taskId: task.id,
          key: task.key || '',
          filename: filename,
          blobUrl: blobUrl,
          revokeTimer: revokeTimer,
          notify: true,
          kind: 'hls',
          tabId: task.tabId,
          startedAt: Date.now()
        });
        schedulePersist();
        // страховка: если событие downloads.onChanged не успело за нами, проверим статус сами
        setTimeout(() => {
          verifyDownload(downloadId);
        }, 2000);
      } catch (e) {
        releaseBlobUrl(blobUrl);
        throw e;
      }
    } catch (e) {
      const text = (e && e.userText) || MG.ERRORS.unknown;
      task.state = 'error';
      task.error = text;
      task.finishedAt = Date.now();
      schedulePersist();
      notify('Media Grab — ошибка', text);
    }
  }

  async function verifyDownload(downloadId) {
    const rec = downloadWatch.get(downloadId);
    if (!rec) return;
    try {
      const found = await browser.downloads.search({ id: downloadId });
      const item = Array.isArray(found) ? found[0] : null;
      if (!item) return;
      if (item.state === 'complete') finishDownload(downloadId, rec, null);
      else if (item.state === 'interrupted') finishDownload(downloadId, rec, downloadErrorText({ message: item.error || '' }));
    } catch (e) { /* не критично */ }
  }

  function finishDownload(downloadId, rec, errorText) {
    downloadWatch.delete(downloadId);
    if (rec.blobUrl) {
      if (rec.revokeTimer) clearTimeout(rec.revokeTimer);
      // браузер уже забрал данные (или загрузка прервана) — освобождаем память
      releaseBlobUrl(rec.blobUrl);
    }
    if (rec.taskId) {
      const task = tasks.get(rec.taskId);
      if (task) {
        task.state = errorText ? 'error' : 'done';
        if (!errorText) task.percent = 100;
        if (rec.filename) task.filename = rec.filename;
        if (errorText) task.error = errorText;
        task.finishedAt = Date.now();
      }
    }
    schedulePersist();
    const show = rec.notify !== false && settingsCache.notifications;
    if (!show) return;
    if (errorText) notify('Media Grab — ошибка', errorText);
    else notify('Media Grab — готово', 'Готово: ' + (rec.filename || 'файл'));
  }

  // ── Слушатели событий (регистрируются синхронно при загрузке event page) ─

  const MEDIA_FILTER = { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other', 'object'] };
  try {
    browser.webRequest.onBeforeRequest.addListener(onBeforeRequest, MEDIA_FILTER);
    // extraInfoSpec ['responseHeaders'] обязателен: в MV3 Firefox без него details.responseHeaders === undefined
    // (и mime/sizeBytes/имя из content-disposition теряются). Разрешение blocking не нужно.
    browser.webRequest.onHeadersReceived.addListener(onHeadersReceived, MEDIA_FILTER, ['responseHeaders']);
    // main_frame в фильтр выше не входит — навигацию слушаем отдельно (сброс данных вкладки)
    browser.webRequest.onBeforeRequest.addListener(onBeforeRequest, { urls: ['<all_urls>'], types: ['main_frame'] });
  } catch (e) { /* webRequest недоступен — расширение всё равно работает на DOM-медиа */ }

  try {
    browser.tabs.onRemoved.addListener((tabId) => {
      tabMedia.delete(tabId);
      for (const pair of Array.from(tasks.entries())) {
        if (pair[1].tabId === tabId) tasks.delete(pair[0]);
      }
      const timer = badgeTimers.get(tabId);
      if (timer) {
        clearTimeout(timer);
        badgeTimers.delete(tabId);
      }
      schedulePersist();
    });

    browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      try {
        if (!changeInfo) return;
        const t = tabMedia.get(tabId);
        if (changeInfo.url) {
          // навигация, в том числе SPA-переход; якорь (#…) страницу не меняет — сравниваем без хеша
          const prev = t ? MG.normalizeUrl(t.url) : '';
          const next = MG.normalizeUrl(changeInfo.url);
          if (!t || prev !== next) resetTab(tabId, changeInfo.url);
        } else if (changeInfo.status === 'loading' && t) {
          // перезагрузка той же страницы
          resetTab(tabId, (tab && tab.url) || t.url);
        }
      } catch (e) { /* ignore */ }
    });
  } catch (e) { /* ignore */ }

  try {
    browser.downloads.onChanged.addListener((delta) => {
      try {
        if (!delta || delta.id === undefined) return;
        const rec = downloadWatch.get(delta.id);
        if (!rec) return;
        if (delta.filename && delta.filename.current) {
          const nm = baseName(delta.filename.current);
          if (nm) rec.filename = nm;
        }
        if (delta.state && delta.state.current === 'complete') {
          finishDownload(delta.id, rec, null);
        } else if (delta.state && delta.state.current === 'interrupted') {
          const errCode = (delta.error && delta.error.current) ? delta.error.current : '';
          finishDownload(delta.id, rec, downloadErrorText({ message: errCode }));
        }
      } catch (e) { /* ignore */ }
    });
  } catch (e) { /* ignore */ }

  try {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes || !changes.settings) return;
      settingsCache = MG.normalizeSettings(changes.settings.newValue);
      refreshAllBadges();
    });
  } catch (e) { /* ignore */ }

  const messageHandlers = {
    'frame-media': (msg, sender) => onFrameMedia(msg, sender),
    'get-media': (msg, sender) => onGetMedia(msg, sender),
    'stat-url': (msg) => onStatUrl(msg),
    'probe-stream': (msg) => onProbeStream(msg),
    'download-item': (msg, sender) => onDownloadItem(msg, sender),
    'get-tasks': (msg) => onGetTasks(msg)
  };

  browser.runtime.onMessage.addListener((msg, sender) => {
    const type = msg && typeof msg === 'object' ? msg.type : '';
    const handler = (typeof type === 'string' && Object.prototype.hasOwnProperty.call(messageHandlers, type)) ? messageHandlers[type] : null;
    if (!handler) return Promise.resolve({ ok: false, error: 'unknown-message' });
    return ready
      .then(() => handler(msg, sender))
      .then((res) => (res === undefined || res === null ? { ok: true } : res))
      .catch((e) => ({ ok: false, error: (e && e.userText) || MG.ERRORS.unknown }));
  });
})();
