/*
 * Media Grab — логика popup.
 * Контракт с lib/shared.js — globalThis.MG (SPEC §5), протокол сообщений — SPEC §7.2, §8.
 * Внешние данные (имена файлов, URL, заголовки) выводятся только через textContent / DOM API.
 */
(() => {
  'use strict';

  const MG = globalThis.MG || null;

  /** Локальная копия дефолтов — только на случай, если lib/shared.js не загрузился. */
  const FALLBACK_SETTINGS = Object.freeze({
    folder: 'Media Grab',
    askWhereToSave: false,
    autoBest: true,
    preferredQuality: 'best',
    musicFirst: true,
    preferredAudioFormat: 'any',
    showImages: true,
    minImageSize: 120,
    showNetwork: true,
    notifications: true,
    filenameTemplate: '{name}_{quality}',
  });

  const FALLBACK_ERRORS = Object.freeze({
    net: 'Ошибка сети. Проверьте подключение и попробуйте ещё раз.',
    drm: 'Поток защищён DRM или шифрованием, которое не поддерживается.',
    encrypted: 'Поток зашифрован, расшифровать его не получилось.',
    blobMse: 'Этот поток нельзя скачать: видео собрано через MediaSource (MSE).',
  });

  const KIND_LABEL = Object.freeze({ video: 'видео', audio: 'музыка', image: 'картинка', hls: 'поток' });
  /** Какие виды медиа показывает каждый таб. Потоки (hls) относятся к «Видео». */
  const TAB_KINDS = Object.freeze({ all: null, video: ['video', 'hls'], audio: ['audio'], image: ['image'] });
  const TAB_ORDER = ['all', 'video', 'audio', 'image'];

  const MAX_STAT_CONCURRENT = 4;
  const POLL_MEDIA_MS = 1500;
  const POLL_TASKS_MS = 700;
  const TOAST_MS = 4000;
  const INITIAL_SCAN_DELAY_MS = 300;
  const MAX_TOASTS = 4;

  /* Инлайновые SVG-пути (24×24). Только статические строки, без внешних данных. */
  const ICONS = Object.freeze({
    video: 'M4.5 6h9A2.5 2.5 0 0 1 16 8.5v7a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 2 15.5v-7A2.5 2.5 0 0 1 4.5 6zm11.5 4.2 4.9-2.9a.8.8 0 0 1 1.2.7v8a.8.8 0 0 1-1.2.7L16 13.8z',
    audio: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
    image: 'M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z',
    hls: 'M12 9.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 1 0 0-4.4zM6.6 15.4a5.2 5.2 0 0 1 0-6.8l1.5 1.5a3.15 3.15 0 0 0 0 3.8zM17.4 8.6a5.2 5.2 0 0 1 0 6.8l-1.5-1.5a3.15 3.15 0 0 0 0-3.8z',
    download: 'M11 4h2v9.6l3.3-3.3 1.4 1.4-5.7 5.7-5.7-5.7 1.4-1.4 3.3 3.3zM5.5 19a1 1 0 0 1 1-1h11a1 1 0 0 1 0 2h-11a1 1 0 0 1-1-1z',
    chevron: 'M7.4 9.6h9.2a.9.9 0 0 1 .64 1.53l-4.6 4.57a.9.9 0 0 1-1.28 0l-4.6-4.57A.9.9 0 0 1 7.4 9.6z',
  });

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    tabId: null,
    settings: { ...FALLBACK_SETTINGS },
    items: [],
    pageTitle: '',
    pageUrl: '',
    mediaLoaded: false,
    unavailable: false,
    filter: 'all',
    query: '',
    /** url -> { ok, sizeBytes, mime, fileName } */
    sizes: new Map(),
    statRequested: new Set(),
    statQueue: [],
    statActive: 0,
    /** url -> { status: 'loading'|'ok'|'error', token, meta?, error? } */
    streams: new Map(),
    /** ключи карточек, у которых раскрыты «Варианты» */
    expanded: new Set(),
    tasks: [],
    /** ключ карточки -> id задачи */
    taskByItem: new Map(),
    /** id задачи -> ключ карточки */
    taskOwner: new Map(),
    /** id задачи -> последнее известное состояние */
    seenTasks: new Map(),
    /** задачи, созданные из этого popup (для них тостим завершение всегда) */
    ownTasks: new Set(),
  };

  const els = {};
  const cards = new Map();
  const toastTimers = new Set();
  let mediaTimer = null;
  let tasksTimer = null;
  let renderQueued = false;
  let settingsWatched = false;
  let panelSeq = 0;

  /* ── Мелкие утилиты ─────────────────────────────────────── */

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgIcon(pathData, size, fillRule) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size || 16));
    svg.setAttribute('height', String(size || 16));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('fill', 'currentColor');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData);
    if (fillRule) path.setAttribute('fill-rule', fillRule);
    svg.appendChild(path);
    return svg;
  }

  function errText(key, fallback) {
    if (MG && MG.ERRORS && typeof MG.ERRORS[key] === 'string' && MG.ERRORS[key]) return MG.ERRORS[key];
    if (typeof fallback === 'string' && fallback) return fallback;
    if (FALLBACK_ERRORS[key]) return FALLBACK_ERRORS[key];
    return 'Произошла ошибка';
  }

  function normalizeSettings(raw) {
    if (MG && typeof MG.normalizeSettings === 'function') {
      try {
        const res = MG.normalizeSettings(raw || {});
        if (res && typeof res === 'object') return { ...FALLBACK_SETTINGS, ...res };
      } catch (err) { /* ниже — резервная нормализация */ }
    }
    return { ...FALLBACK_SETTINGS, ...(raw && typeof raw === 'object' ? raw : {}) };
  }

  async function sendMessage(message) {
    if (typeof browser === 'undefined' || !browser || !browser.runtime || typeof browser.runtime.sendMessage !== 'function') {
      throw new Error('runtime-unavailable');
    }
    return browser.runtime.sendMessage(message);
  }

  function isPreviewableUrl(url) {
    return typeof url === 'string' && (/^https?:\/\//i.test(url) || /^blob:/i.test(url));
  }

  function itemKey(item) {
    if (item && item.id !== undefined && item.id !== null && String(item.id) !== '') return String(item.id);
    return String((item && item.url) || '');
  }

  function itemLabel(item) {
    if (!item) return 'медиа';
    const url = typeof item.url === 'string' ? item.url : '';
    if (typeof item.name === 'string' && item.name.trim()) return item.name.trim();
    if (MG && typeof MG.guessNameFromUrl === 'function') {
      try {
        const guessed = MG.guessNameFromUrl(url);
        if (guessed) return String(guessed);
      } catch (err) { /* игнорируем */ }
    }
    if (url) {
      try {
        const parsed = new URL(url);
        const seg = parsed.pathname.split('/').filter(Boolean).pop();
        if (seg) return decodeURIComponent(seg);
      } catch (err) { /* невалидный URL — покажем как есть */ }
    }
    return url || 'медиа';
  }

  function hostOf(url) {
    if (typeof url !== 'string' || !url) return '';
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.hostname.replace(/^www\./i, '');
    } catch (err) { /* невалидный URL */ }
    if (/^blob:/i.test(url)) {
      try {
        return new URL(url.slice(5)).hostname.replace(/^www\./i, '');
      } catch (err) {
        return 'blob';
      }
    }
    return '';
  }

  function humanSize(bytes) {
    if (MG && typeof MG.humanSize === 'function') {
      try {
        const text = MG.humanSize(bytes);
        if (text) return String(text);
      } catch (err) { /* резервный формат ниже */ }
    }
    if (typeof bytes !== 'number' || !isFinite(bytes) || bytes <= 0) return '';
    const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
    let value = bytes;
    let idx = 0;
    while (value >= 1024 && idx < units.length - 1) {
      value /= 1024;
      idx += 1;
    }
    return (idx === 0 ? String(Math.round(value)) : value.toFixed(1)) + ' ' + units[idx];
  }

  function formatBandwidth(bandwidth) {
    const n = Number(bandwidth);
    if (!isFinite(n) || n <= 0) return '';
    if (n >= 1e6) return (Math.round(n / 1e5) / 10).toFixed(1) + ' Мбит/с';
    return Math.max(1, Math.round(n / 1e3)) + ' Кбит/с';
  }

  function formatDuration(seconds) {
    const n = Number(seconds);
    if (!isFinite(n) || n <= 0) return '';
    const total = Math.round(n);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? h + ':' + mm + ':' + ss : m + ':' + ss;
  }

  /* ── Тосты ──────────────────────────────────────────────── */

  function toast(text, type, ms) {
    if (!els.toasts) return;
    const message = String(text === undefined || text === null ? '' : text).trim();
    if (!message) return;
    const node = el('div', 'toast toast-' + (type || 'info'), message);
    els.toasts.appendChild(node);
    while (els.toasts.childElementCount > MAX_TOASTS) {
      const first = els.toasts.firstElementChild;
      if (!first) break;
      first.remove();
    }
    const timer = setTimeout(() => {
      toastTimers.delete(timer);
      node.classList.add('is-leaving');
      setTimeout(() => node.remove(), 180);
    }, typeof ms === 'number' && ms > 0 ? ms : TOAST_MS);
    toastTimers.add(timer);
  }

  /* ── Настройки и вкладка ────────────────────────────────── */

  async function loadSettings() {
    let raw = null;
    try {
      if (typeof browser !== 'undefined' && browser && browser.storage && browser.storage.local) {
        const data = await browser.storage.local.get('settings');
        raw = data ? data.settings : null;
      }
    } catch (err) {
      raw = null;
    }
    state.settings = normalizeSettings(raw);
    watchSettings();
  }

  function watchSettings() {
    if (settingsWatched) return;
    settingsWatched = true;
    try {
      if (typeof browser !== 'undefined' && browser && browser.storage && browser.storage.onChanged) {
        browser.storage.onChanged.addListener((changes, area) => {
          if (area !== 'local' || !changes || !changes.settings) return;
          state.settings = normalizeSettings(changes.settings.newValue);
          scheduleRender();
        });
      }
    } catch (err) { /* подписка необязательна */ }
  }

  async function resolveTabId() {
    const fromQuery = Number(new URLSearchParams(location.search).get('tabId'));
    if (Number.isFinite(fromQuery) && fromQuery > 0) {
      state.tabId = fromQuery;
      return;
    }
    try {
      if (typeof browser !== 'undefined' && browser && browser.tabs && browser.tabs.query) {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        state.tabId = tabs && tabs[0] && Number.isFinite(tabs[0].id) ? tabs[0].id : null;
      }
    } catch (err) {
      state.tabId = null;
    }
  }

  async function triggerScan() {
    if (state.tabId === null || state.tabId === undefined) return;
    try {
      await browser.tabs.sendMessage(state.tabId, { type: 'scan' });
    } catch (err) {
      /* «no receiving end» / служебная страница — просто ждём get-media */
    }
  }

  /* ── Опрос фона ─────────────────────────────────────────── */

  async function loadMedia() {
    if (state.tabId === null || state.tabId === undefined) {
      if (!state.unavailable) {
        state.unavailable = true;
        scheduleRender();
      }
      return;
    }
    let res;
    try {
      res = await sendMessage({ type: 'get-media', tabId: state.tabId });
    } catch (err) {
      setUnavailable(true);
      return;
    }
    if (!res || typeof res !== 'object' || res.ok === false) {
      setUnavailable(true);
      return;
    }
    setUnavailable(false);
    state.mediaLoaded = true;
    state.items = Array.isArray(res.items) ? res.items.filter((it) => it && typeof it === 'object' && it.url) : [];
    if (typeof res.pageUrl === 'string') state.pageUrl = res.pageUrl;
    if (typeof res.pageTitle === 'string') state.pageTitle = res.pageTitle;
    enqueueStats(state.items);
    scheduleRender();
  }

  function setUnavailable(flag) {
    const next = !!flag;
    if (state.unavailable === next) return;
    state.unavailable = next;
    if (next) {
      state.items = [];
      state.statQueue.length = 0;
      state.sizes.clear();
      state.statRequested.clear();
    }
    scheduleRender();
  }

  async function loadTasks() {
    if (state.tabId === null || state.tabId === undefined) return;
    let res;
    try {
      res = await sendMessage({ type: 'get-tasks', tabId: state.tabId });
    } catch (err) {
      return;
    }
    if (!res || typeof res !== 'object' || !Array.isArray(res.tasks)) return;
    applyTasks(res.tasks);
  }

  function applyTasks(rawTasks) {
    const tasks = rawTasks.filter((t) => t && typeof t === 'object' && t.id !== undefined && t.id !== null);
    state.tasks = tasks;
    const present = new Set(tasks.map((t) => String(t.id)));

    // убираем привязки к исчезнувшим задачам
    for (const [key, taskId] of Array.from(state.taskByItem)) {
      if (!present.has(String(taskId))) {
        state.taskByItem.delete(key);
        state.taskOwner.delete(String(taskId));
      }
    }
    for (const id of Array.from(state.seenTasks.keys())) {
      if (!present.has(String(id))) state.seenTasks.delete(id);
    }

    // Привязка задач к карточкам. Договорённость с ядром: background хранит `key`
    // из download-item в task.key и отдаёт его в get-tasks. Порядок задач — по времени
    // старта (старые → новые), поэтому последняя задача с тем же key побеждает.
    for (const task of tasks) {
      const id = String(task.id);
      const taskKey = typeof task.key === 'string' && task.key ? task.key : '';
      if (taskKey) {
        state.taskByItem.set(taskKey, id);
        state.taskOwner.set(id, taskKey);
        continue;
      }
      // задача уже связана через taskId из ответа download-item
      if (state.taskOwner.has(id)) continue;
      // фолбэк для задач без key: сопоставление по названию
      const title = typeof task.title === 'string' ? task.title : '';
      if (!title) continue;
      for (const item of state.items) {
        const key = itemKey(item);
        if (state.taskByItem.has(key)) continue;
        if (itemLabel(item) === title) {
          state.taskByItem.set(key, id);
          state.taskOwner.set(id, key);
          break;
        }
      }
    }

    // переходы состояний — тосты
    for (const task of tasks) {
      const id = String(task.id);
      const prev = state.seenTasks.get(id);
      if (prev === task.state) continue;
      state.seenTasks.set(id, task.state);
      const isFirstSeen = prev === undefined;
      if (isFirstSeen && !state.ownTasks.has(id)) continue;
      if (task.state === 'done') {
        toast('Готово: ' + (task.filename || task.title || 'файл'), 'success');
      } else if (task.state === 'error') {
        toast(task.error ? String(task.error) : 'Ошибка загрузки', 'error');
      }
    }

    scheduleRender();
  }

  function startPolling() {
    stopPolling();
    mediaTimer = setInterval(() => {
      if (document.visibilityState === 'visible') loadMedia();
    }, POLL_MEDIA_MS);
    tasksTimer = setInterval(() => {
      if (document.visibilityState === 'visible') loadTasks();
    }, POLL_TASKS_MS);
    loadTasks();
  }

  function stopPolling() {
    if (mediaTimer !== null) {
      clearInterval(mediaTimer);
      mediaTimer = null;
    }
    if (tasksTimer !== null) {
      clearInterval(tasksTimer);
      tasksTimer = null;
    }
  }

  /* ── stat-url: фоновый запрос размеров, не больше 4 одновременно ── */

  /**
   * Размер (HEAD/GET Range) запрашиваем только для видео и аудио:
   * картинок это не касается (их могут быть сотни — лишние запросы на чужой сервер),
   * а размер m3u8-плейлиста ничего не говорит о потоке.
   */
  const STAT_KINDS = Object.freeze({ video: true, audio: true });

  function enqueueStats(items) {
    for (const item of items) {
      const url = item.url;
      if (typeof url !== 'string' || !url) continue;
      if (!STAT_KINDS[item.kind]) continue;
      if (item.isBlob) continue;
      if (!/^https?:\/\//i.test(url)) continue;
      if (typeof item.sizeBytes === 'number' && item.sizeBytes > 0) continue;
      if (state.statRequested.has(url)) continue;
      state.statRequested.add(url);
      state.statQueue.push(url);
    }
    pumpStats();
  }

  function pumpStats() {
    while (state.statActive < MAX_STAT_CONCURRENT && state.statQueue.length) {
      const url = state.statQueue.shift();
      if (state.sizes.has(url)) continue;
      state.statActive += 1;
      void runStat(url);
    }
  }

  async function runStat(url) {
    try {
      let res = null;
      try {
        res = await sendMessage({ type: 'stat-url', url });
      } catch (err) {
        res = null;
      }
      if (res && res.ok) {
        state.sizes.set(url, {
          ok: true,
          sizeBytes: Number(res.sizeBytes) || 0,
          mime: typeof res.mime === 'string' ? res.mime : '',
          fileName: typeof res.fileName === 'string' ? res.fileName : '',
        });
      } else {
        state.sizes.set(url, { ok: false });
      }
    } catch (err) {
      state.sizes.set(url, { ok: false });
    } finally {
      state.statActive = Math.max(0, state.statActive - 1);
      scheduleRender();
      pumpStats();
    }
  }

  /* ── probe-stream ───────────────────────────────────────── */

  function requestProbe(url) {
    if (typeof url !== 'string' || !url) return;
    const existing = state.streams.get(url);
    if (existing && (existing.status === 'loading' || existing.status === 'ok')) return;
    const token = String(Date.now()) + '-' + Math.random().toString(36).slice(2);
    state.streams.set(url, { status: 'loading', token });
    sendMessage({ type: 'probe-stream', url })
      .then((res) => {
        const current = state.streams.get(url);
        if (!current || current.token !== token) return;
        if (res && res.ok && res.meta && typeof res.meta === 'object') {
          state.streams.set(url, { status: 'ok', token, meta: res.meta });
        } else {
          state.streams.set(url, {
            status: 'error',
            token,
            error: res && res.error ? String(res.error) : errText('net'),
          });
        }
        scheduleRender();
      })
      .catch(() => {
        const current = state.streams.get(url);
        if (!current || current.token !== token) return;
        state.streams.set(url, { status: 'error', token, error: errText('net') });
        scheduleRender();
      });
  }

  /* ── Автовыбор ──────────────────────────────────────────── */

  function autoPick(items, settings) {
    if (!Array.isArray(items) || !items.length) return null;
    if (MG && typeof MG.autoPick === 'function') {
      try {
        const pick = MG.autoPick(items, settings);
        if (pick && pick.item) return pick;
        return null;
      } catch (err) {
        /* ниже — резервный выбор */
      }
    }
    return fallbackAutoPick(items, settings);
  }

  /** Минимальный резервный автовыбор, если MG.autoPick недоступен. */
  function fallbackAutoPick(items, settings) {
    const s = settings || FALLBACK_SETTINGS;
    const enabled = items.filter((it) => it && (it.kind !== 'image' || s.showImages));
    if (!enabled.length) return null;
    const audio = enabled.filter((it) => it.kind === 'audio');
    if (s.musicFirst && audio.length) {
      const item = audio[0];
      const ext = String(item.url).split('?')[0].split('.').pop() || '';
      return { item, why: 'аудио' + (ext ? ' · ' + ext.toLowerCase() : '') };
    }
    const video = enabled.filter((it) => it.kind === 'video');
    if (video.length) {
      const item = video[0];
      return { item, why: [item.quality || '', 'видео'].filter(Boolean).join(' · ') };
    }
    const hls = enabled.filter((it) => it.kind === 'hls');
    if (hls.length) return { item: hls[0], why: 'поток' + (hls[0].quality ? ' · ' + hls[0].quality : '') };
    const image = enabled.filter((it) => it.kind === 'image');
    if (image.length) return { item: image[0], why: 'картинка' };
    return null;
  }

  /* ── Рендер ─────────────────────────────────────────────── */

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    const raf = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame
      : (fn) => setTimeout(fn, 16);
    raf(() => {
      renderQueued = false;
      try {
        render();
      } catch (err) {
        // Ошибка отрисовки не должна ронять опрос и весь список.
        try { console.error('[Media Grab] Ошибка отрисовки popup:', err); } catch (e) { /* консоль недоступна */ }
      }
    });
  }

  function countFor(items, tab) {
    const kinds = TAB_KINDS[tab];
    if (!kinds) return items.length;
    let n = 0;
    for (const item of items) {
      if (item && kinds.indexOf(item.kind) !== -1) n += 1;
    }
    return n;
  }

  /** Отфильтрованные карточки для текущего таба/поиска: [{ key, item }] (формат reconcile). */
  function visibleEntries() {
    const kinds = TAB_KINDS[state.filter];
    const query = state.query;
    const out = [];
    for (const item of state.items) {
      if (!item || typeof item !== 'object') continue;
      if (kinds && kinds.indexOf(item.kind) === -1) continue;
      if (query) {
        const haystack = (itemLabel(item) + ' ' + (typeof item.url === 'string' ? item.url : '')).toLowerCase();
        if (haystack.indexOf(query) === -1) continue;
      }
      out.push({ key: itemKey(item), item });
    }
    return out;
  }

  function render() {
    const items = Array.isArray(state.items) ? state.items : [];

    for (const tab of TAB_ORDER) {
      const btn = els.tabs ? els.tabs.querySelector('[data-tab="' + tab + '"]') : null;
      if (!btn) continue;
      const count = countFor(items, tab);
      const countEl = btn.querySelector('.tab-count');
      if (countEl) countEl.textContent = String(count);
      btn.classList.toggle('is-empty', count === 0);
      const active = state.filter === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    }

    const unavailable = state.unavailable || state.tabId === null || state.tabId === undefined;
    if (els.controls) els.controls.hidden = unavailable;

    if (unavailable) {
      clearCards();
      if (els.list) els.list.hidden = true;
      if (els.filterEmpty) els.filterEmpty.hidden = true;
      if (els.emptyState) els.emptyState.hidden = true;
      if (els.unavailable) els.unavailable.hidden = false;
      return;
    }
    if (els.unavailable) els.unavailable.hidden = true;
    if (els.list) els.list.setAttribute('aria-labelledby', 'tab-' + state.filter);

    renderBest(items);

    const visible = visibleEntries();
    reconcile(visible);

    const total = items.length;
    const hasVisible = visible.length > 0;
    if (els.list) els.list.hidden = !hasVisible;
    if (els.emptyState) els.emptyState.hidden = !state.mediaLoaded || total > 0;
    if (els.filterEmpty) els.filterEmpty.hidden = !(state.mediaLoaded && total > 0 && !hasVisible);
  }

  function renderBest(items) {
    if (!els.btnBest || !els.bestHint) return;
    const settings = state.settings || FALLBACK_SETTINGS;
    if (!settings.autoBest) {
      els.btnBest.hidden = true;
      els.btnBest.disabled = true;
      els.bestHint.hidden = false;
      return;
    }
    els.btnBest.hidden = false;
    els.bestHint.hidden = true;
    const pick = autoPick(items, settings);
    if (pick && pick.item) {
      const why = bestWhy(pick);
      els.btnBest.disabled = false;
      if (els.bestSub) els.bestSub.textContent = why;
      els.btnBest.setAttribute('aria-label', 'Скачать лучшее: ' + why);
    } else {
      els.btnBest.disabled = true;
      if (els.bestSub) els.bestSub.textContent = items.length ? 'Нет подходящего варианта' : '';
      els.btnBest.setAttribute('aria-label', 'Скачать лучшее');
    }
  }

  /**
   * Подпись кнопки «Скачать лучшее». Для потоков это всегда «поток · <качество>»:
   * даже если ядро вернёт неожиданный why (например, «аудио · …»), подпись не должна
   * обещать аудио — кнопка скачивает поток.
   */
  function bestWhy(pick) {
    const item = pick && pick.item;
    let why = pick && typeof pick.why === 'string' ? pick.why.trim() : '';
    if (item && item.kind === 'hls') {
      const quality = item.quality ? String(item.quality) : qualityText(item);
      if (!why || /^аудио/i.test(why)) why = 'поток' + (quality ? ' · ' + quality : '');
    }
    if (!why) why = itemLabel(item);
    return why;
  }

  function clearCards() {
    for (const card of cards.values()) card.el.remove();
    cards.clear();
  }

  function previewUrl(item) {
    if (!item || item.isBlob) return null;
    const candidates = [];
    if (item.kind === 'image') candidates.push(item.url);
    if (item.poster) candidates.push(item.poster);
    for (const candidate of candidates) {
      if (isPreviewableUrl(candidate)) return candidate;
    }
    return null;
  }

  function qualityText(item) {
    if (item.quality) return String(item.quality);
    if (item.kind === 'image') {
      if (item.width && item.height) return item.width + '×' + item.height;
      return '';
    }
    const height = Number(item.height);
    if (isFinite(height) && height >= 144) return height + 'p';
    return '';
  }

  function sizeLabel(item) {
    if (typeof item.sizeBytes === 'number' && item.sizeBytes > 0) {
      return humanSize(item.sizeBytes);
    }
    const cached = state.sizes.get(item.url);
    if (cached && cached.ok && typeof cached.sizeBytes === 'number' && cached.sizeBytes > 0) {
      return humanSize(cached.sizeBytes);
    }
    return '';
  }

  /**
   * Шифрование потока для чипа на карточке:
   *  - AES-128 → нейтральный чип «AES-128» (расширение такие потоки скачивает);
   *  - неподдерживаемый метод (SAMPLE-AES и т. п.) или метод неизвестен → «🔒 защищённый поток»;
   *  - не зашифрован → null.
   */
  function encryptionInfo(item) {
    if (!item) return null;
    let encrypted = item.encrypted === true;
    let method = typeof item.encryptionMethod === 'string' ? item.encryptionMethod.trim().toUpperCase() : '';
    const stream = state.streams.get(item.url);
    if (stream && stream.status === 'ok' && stream.meta && stream.meta.type === 'media') {
      // результат probe-stream точнее данных элемента
      encrypted = !!stream.meta.encrypted;
      method = typeof stream.meta.encryptionMethod === 'string' ? stream.meta.encryptionMethod.trim().toUpperCase() : '';
    }
    if (!encrypted || method === 'NONE') return null;
    if (method === 'AES-128') return { text: 'AES-128', tone: 'crypto' };
    return { text: '🔒 защищённый поток', tone: 'lock' };
  }

  function taskForItem(key) {
    const taskId = state.taskByItem.get(key);
    if (taskId === undefined) return null;
    const id = String(taskId);
    for (const task of state.tasks) {
      if (task && String(task.id) === id) return task;
    }
    return null;
  }

  function createCard(item) {
    const key = itemKey(item);
    const kind = KIND_LABEL[item.kind] ? item.kind : 'video';

    const root = el('article', 'card');
    root.tabIndex = 0;
    root.dataset.key = key;

    const thumb = el('div', 'thumb');
    thumb.dataset.kind = kind;

    const img = document.createElement('img');
    img.className = 'thumb-img';
    img.setAttribute('alt', '');
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    img.setAttribute('referrerpolicy', 'no-referrer');
    img.addEventListener('load', () => {
      if (img.getAttribute('src')) thumb.classList.add('is-loaded');
    });
    img.addEventListener('error', () => {
      thumb.classList.remove('is-loaded');
      img.removeAttribute('src');
    });

    const icon = el('span', 'thumb-icon');
    icon.setAttribute('aria-hidden', 'true');
    icon.appendChild(svgIcon(ICONS[kind] || ICONS.video, 24));

    thumb.append(img, icon);

    const body = el('div', 'card-body');
    const top = el('div', 'card-top');
    const main = el('div', 'card-main');
    const title = el('div', 'card-title');
    const domain = el('div', 'card-domain');
    main.append(title, domain);

    const action = el('div', 'card-action');
    top.append(main, action);

    const chips = el('div', 'chips');
    const chipKind = el('span', 'chip chip-kind');
    const chipQuality = el('span', 'chip chip-quality');
    const chipSize = el('span', 'chip chip-size');
    const chipSource = el('span', 'chip chip-source');
    const chipLock = el('span', 'chip chip-enc');
    chipQuality.hidden = true;
    chipSize.hidden = true;
    chipSource.hidden = true;
    chipLock.hidden = true;
    chips.append(chipKind, chipQuality, chipSize, chipSource, chipLock);

    body.append(top, chips);

    let toggle = null;
    let panel = null;
    const extra = el('div', 'card-extra');
    extra.hidden = true;
    if (item.kind === 'hls') {
      panelSeq += 1;
      toggle = el('button', 'variants-toggle');
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-controls', 'variants-panel-' + panelSeq);
      const chev = el('span', 'chev');
      chev.setAttribute('aria-hidden', 'true');
      chev.appendChild(svgIcon(ICONS.chevron, 12));
      toggle.append(chev, el('span', null, 'Варианты'));
      panel = el('div', 'variants-panel');
      panel.id = 'variants-panel-' + panelSeq;
      panel.hidden = true;
      extra.append(toggle, panel);
      extra.hidden = false;
    }
    body.appendChild(extra);

    root.append(thumb, body);

    return {
      key,
      el: root,
      item,
      imgSrc: null,
      actionMode: null,
      actionTaskId: null,
      actionNode: null,
      progressFill: null,
      progressText: null,
      progressWrap: null,
      panelSig: null,
      panelItemUrl: null,
      refs: { thumb, img, icon, title, domain, action, chipKind, chipQuality, chipSize, chipSource, chipLock, toggle, panel, extra },
    };
  }

  function updateCard(card, item) {
    const r = card.refs;
    card.item = item;

    const label = itemLabel(item);
    r.title.textContent = label;
    r.title.title = label;

    const host = hostOf(item.url);
    r.domain.textContent = host || (item.isBlob ? 'blob' : '');
    r.domain.hidden = !r.domain.textContent;

    const kind = KIND_LABEL[item.kind] ? item.kind : 'video';
    if (r.thumb.dataset.kind !== kind) r.thumb.dataset.kind = kind;
    r.chipKind.textContent = item.isBlob ? KIND_LABEL[kind] + ' · blob' : KIND_LABEL[kind];

    const quality = qualityText(item);
    r.chipQuality.textContent = quality;
    r.chipQuality.hidden = !quality;

    const size = sizeLabel(item);
    r.chipSize.textContent = size;
    r.chipSize.hidden = !size;

    const isDom = item.source === 'dom' || (item.source === undefined && item.fromElement === true);
    const sourceText = isDom ? 'DOM' : (item.source === 'network' ? 'сеть' : '');
    r.chipSource.textContent = sourceText;
    r.chipSource.hidden = !sourceText;
    r.chipSource.classList.toggle('chip-dom', sourceText === 'DOM');
    r.chipSource.classList.toggle('chip-net', sourceText === 'сеть');

    const enc = encryptionInfo(item);
    r.chipLock.textContent = enc ? enc.text : '';
    r.chipLock.hidden = !enc;
    r.chipLock.classList.toggle('chip-lock', !!enc && enc.tone === 'lock');
    r.chipLock.classList.toggle('chip-crypto', !!enc && enc.tone === 'crypto');

    const preview = previewUrl(item);
    if (preview && card.imgSrc !== preview) {
      card.imgSrc = preview;
      r.thumb.classList.remove('is-loaded');
      r.img.setAttribute('src', preview);
    } else if (!preview && card.imgSrc) {
      card.imgSrc = null;
      r.thumb.classList.remove('is-loaded');
      r.img.removeAttribute('src');
    }

    updateAction(card, item);
    if (item.kind === 'hls') updateVariants(card, item);
  }

  function updateAction(card, item) {
    const r = card.refs;
    const task = taskForItem(card.key);
    let mode = 'dl';
    if (task) {
      if (task.state === 'running') mode = 'running';
      else if (task.state === 'done') mode = 'done';
      else mode = 'error';
    }
    const taskId = task ? String(task.id) : null;

    if (card.actionMode === mode && card.actionTaskId === taskId && card.actionNode) {
      if (mode === 'running') updateProgressNode(card, task);
      else if (mode === 'done') {
        card.actionNode.title = 'Готово: ' + (task.filename || task.title || itemLabel(item)) + '. Скачать ещё раз';
      } else if (mode === 'error') {
        card.actionNode.title = task.error ? String(task.error) : 'Ошибка загрузки';
      } else {
        card.actionNode.setAttribute('aria-label', 'Скачать ' + itemLabel(item));
      }
      return;
    }

    card.actionMode = mode;
    card.actionTaskId = taskId;
    card.progressFill = null;
    card.progressText = null;
    card.progressWrap = null;
    r.action.textContent = '';

    let node;
    if (mode === 'dl') {
      node = el('button', 'dl-btn');
      node.type = 'button';
      node.title = 'Скачать';
      node.setAttribute('aria-label', 'Скачать ' + itemLabel(item));
      node.appendChild(svgIcon(ICONS.download, 16));
      node.addEventListener('click', (event) => {
        event.stopPropagation();
        void startDownloadForItem(card.item);
      });
      r.action.appendChild(node);
    } else if (mode === 'running') {
      node = el('div', 'progress');
      node.setAttribute('role', 'progressbar');
      node.setAttribute('aria-valuemin', '0');
      node.setAttribute('aria-valuemax', '100');
      node.setAttribute('aria-label', 'Загрузка ' + itemLabel(item));
      const track = el('div', 'progress-track');
      const fill = el('div', 'progress-fill');
      track.appendChild(fill);
      const text = el('span', 'progress-text');
      node.append(track, text);
      card.progressFill = fill;
      card.progressText = text;
      card.progressWrap = node;
      r.action.appendChild(node);
      updateProgressNode(card, task);
    } else {
      node = el('button', 'task-badge ' + (mode === 'done' ? 'task-done' : 'task-error'));
      node.type = 'button';
      node.textContent = mode === 'done' ? '✓ Готово' : 'Ошибка';
      if (mode === 'done') {
        node.title = 'Готово: ' + (task.filename || task.title || itemLabel(item)) + '. Скачать ещё раз';
        node.setAttribute('aria-label', 'Готово. Скачать ещё раз');
      } else {
        const error = task.error ? String(task.error) : 'Ошибка загрузки';
        node.title = error;
        node.setAttribute('aria-label', 'Ошибка: ' + error + '. Повторить скачивание');
      }
      node.addEventListener('click', (event) => {
        event.stopPropagation();
        void startDownloadForItem(card.item);
      });
      r.action.appendChild(node);
    }
    card.actionNode = node;
  }

  function updateProgressNode(card, task) {
    const raw = task && typeof task.percent === 'number' ? task.percent : 0;
    const pct = Math.max(0, Math.min(100, Math.round(raw)));
    if (card.progressFill) card.progressFill.style.width = pct + '%';
    if (card.progressText) card.progressText.textContent = pct + '%';
    if (card.progressWrap) card.progressWrap.setAttribute('aria-valuenow', String(pct));
  }

  /* ── HLS: панель вариантов ──────────────────────────────── */

  function toggleVariants(card, item) {
    if (!card || !item) return;
    if (state.expanded.has(card.key)) {
      state.expanded.delete(card.key);
    } else {
      state.expanded.add(card.key);
      requestProbe(item.url);
    }
    card.panelSig = null;
    updateVariants(card, item);
  }

  function updateVariants(card, item) {
    const r = card.refs;
    if (!r.toggle || !r.panel) return;
    const expanded = state.expanded.has(card.key);
    r.toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    r.panel.hidden = !expanded;
    card.el.classList.toggle('is-expanded', expanded);
    if (!expanded) return;

    const stream = state.streams.get(item.url);
    const sig = stream ? stream.status + ':' + (stream.token || '') : 'idle';
    if (card.panelSig === sig && card.panelItemUrl === item.url) return;
    card.panelSig = sig;
    card.panelItemUrl = item.url;
    buildVariantsPanel(card, item, stream);
  }

  function buildVariantsPanel(card, item, stream) {
    const r = card.refs;
    r.panel.textContent = '';

    if (!stream || stream.status === 'loading') {
      r.panel.appendChild(el('div', 'variants-status', 'Читаем плейлист…'));
      return;
    }

    if (stream.status === 'error') {
      r.panel.appendChild(el('div', 'variants-status is-error', stream.error || errText('net')));
      const retry = el('button', 'variants-retry', 'Повторить');
      retry.type = 'button';
      retry.addEventListener('click', (event) => {
        event.stopPropagation();
        state.streams.delete(item.url);
        requestProbe(item.url);
        card.panelSig = null;
        updateVariants(card, card.item);
      });
      r.panel.appendChild(retry);
      return;
    }

    const meta = stream.meta;
    if (!meta || typeof meta !== 'object') {
      r.panel.appendChild(el('div', 'variants-status is-error', 'Не удалось разобрать плейлист'));
      return;
    }

    if (meta.type === 'master') {
      const variants = Array.isArray(meta.variants) ? meta.variants : [];
      const audio = Array.isArray(meta.audio) ? meta.audio : [];
      let rows = 0;

      for (const variant of variants) {
        if (!variant || typeof variant.url !== 'string' || !variant.url) continue;
        const label = variantLabel(variant);
        const subParts = [];
        if (variant.codecs) subParts.push(String(variant.codecs));
        const fps = Number(variant.frameRate);
        if (isFinite(fps) && fps > 0) subParts.push(Math.round(fps) + ' кадр/с');
        r.panel.appendChild(makeVariantRow(card, item, label, subParts.join(' · '), () => ({
          type: 'download-item',
          tabId: state.tabId,
          url: item.url,
          kind: 'hls',
          key: itemKey(card.item || item),
          hlsPlaylist: variant.url,
          audioOnly: false,
          quality: variant.height ? variant.height + 'p' : (variant.name || undefined),
          name: itemLabel(item),
          pageTitle: state.pageTitle || undefined,
        })));
        rows += 1;
      }

      for (const track of audio) {
        if (!track || typeof track.url !== 'string' || !track.url) continue;
        const labelParts = ['Аудио'];
        const shortName = track.language || track.name;
        if (shortName) labelParts.push(String(shortName));
        if (track.isDefault) labelParts.push('по умолчанию');
        const subParts = [];
        if (track.name && track.language && track.name !== track.language) subParts.push(String(track.name));
        if (track.group) subParts.push('группа ' + track.group);
        r.panel.appendChild(makeVariantRow(card, item, labelParts.join(' · '), subParts.join(' · '), () => ({
          type: 'download-item',
          tabId: state.tabId,
          url: item.url,
          kind: 'hls',
          key: itemKey(card.item || item),
          hlsPlaylist: track.url,
          audioOnly: true,
          quality: 'audio',
          name: itemLabel(item),
          pageTitle: state.pageTitle || undefined,
        })));
        rows += 1;
      }

      if (!rows) r.panel.appendChild(el('div', 'variants-status', 'В плейлисте нет вариантов для скачивания'));
      return;
    }

    // media-плейлист
    const segmentCount = typeof meta.segmentCount === 'number'
      ? meta.segmentCount
      : (Array.isArray(meta.segments) ? meta.segments.length : null);
    const duration = formatDuration(meta.duration);
    const infoParts = [];
    if (segmentCount !== null) infoParts.push('сегментов: ' + segmentCount);
    if (duration) infoParts.push('длительность ' + duration);
    infoParts.push(meta.encrypted ? ('шифрование: ' + (meta.encryptionMethod || 'да')) : 'без шифрования');
    r.panel.appendChild(el('div', 'variants-status', infoParts.join(' · ')));

    const method = meta.encryptionMethod ? String(meta.encryptionMethod).toUpperCase() : '';
    const unsupported = !!meta.encrypted && method && method !== 'AES-128' && method !== 'NONE';
    if (unsupported) {
      r.panel.appendChild(el('div', 'variants-status is-error', errText('drm')));
      return;
    }

    const label = item.quality ? 'Скачать поток · ' + item.quality : 'Скачать поток';
    r.panel.appendChild(makeVariantRow(card, item, label, item.isBlob ? 'blob' : '', () => ({
      type: 'download-item',
      tabId: state.tabId,
      url: item.url,
      kind: 'hls',
      key: itemKey(card.item || item),
      hlsPlaylist: item.url,
      audioOnly: false,
      quality: item.quality || undefined,
      name: itemLabel(item),
      pageTitle: state.pageTitle || undefined,
    })));
  }

  function variantLabel(variant) {
    const name = variant.name
      || (variant.height ? variant.height + 'p' : '')
      || (variant.resolution ? String(variant.resolution) : '')
      || 'поток';
    const bandwidth = formatBandwidth(variant.bandwidth);
    return bandwidth ? name + ' · ' + bandwidth : name;
  }

  function makeVariantRow(card, item, label, sub, buildPayload) {
    const row = el('div', 'variant-row');
    const text = el('div', 'variant-text');
    const labelNode = el('span', 'variant-label', label);
    labelNode.title = label;
    const subNode = el('span', 'variant-sub', sub || '');
    text.append(labelNode, subNode);

    const button = el('button', 'variant-dl');
    button.type = 'button';
    button.title = 'Скачать';
    button.setAttribute('aria-label', 'Скачать: ' + label);
    button.appendChild(svgIcon(ICONS.download, 14));
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      void sendDownload(buildPayload(), card.item || item);
    });

    row.append(text, button);
    return row;
  }

  /* ── Скачивание ─────────────────────────────────────────── */

  async function startDownloadForItem(item) {
    if (!item || typeof item.url !== 'string' || !item.url) return;
    const payload = {
      type: 'download-item',
      tabId: state.tabId,
      url: item.url,
      kind: item.kind,
      key: itemKey(item),
      name: itemLabel(item),
      pageTitle: state.pageTitle || undefined,
      quality: item.quality || undefined,
    };
    if (item.isBlob) payload.isBlob = true;
    if (item.kind === 'hls') payload.hlsPlaylist = item.url;
    await sendDownload(payload, item);
  }

  async function sendDownload(payload, item) {
    let res;
    try {
      res = await sendMessage(payload);
    } catch (err) {
      toast(errText('net'), 'error');
      return;
    }
    if (res && res.ok) {
      toast('Скачивание начато', 'info');
      if (res.taskId && res.taskId !== '') {
        const id = String(res.taskId);
        const key = typeof payload.key === 'string' && payload.key
          ? payload.key
          : (item ? itemKey(item) : '');
        if (key) {
          state.taskByItem.set(key, id);
          state.taskOwner.set(id, key);
        }
        // ядро может вернуть key в ответе — учитываем и его
        if (typeof res.key === 'string' && res.key && res.key !== key) {
          state.taskByItem.set(res.key, id);
          state.taskOwner.set(id, res.key);
        }
        state.ownTasks.add(id);
      }
      scheduleRender();
      void loadTasks();
    } else {
      const error = res && res.error ? String(res.error) : errText('net');
      toast(error, 'error');
    }
  }

  async function onBestClick() {
    const pick = autoPick(state.items, state.settings);
    if (!pick || !pick.item) {
      toast('На этой странице нечего скачать', 'info');
      return;
    }
    const item = pick.item;
    if (item.kind !== 'hls') {
      await startDownloadForItem(item);
      return;
    }

    if (els.btnBest) els.btnBest.disabled = true;
    try {
      let res;
      try {
        res = await sendMessage({ type: 'probe-stream', url: item.url });
      } catch (err) {
        toast(errText('net'), 'error');
        return;
      }
      if (!res || !res.ok || !res.meta || typeof res.meta !== 'object') {
        toast(res && res.error ? String(res.error) : errText('net'), 'error');
        return;
      }
      const meta = res.meta;

      if (meta.type === 'media') {
        const method = meta.encryptionMethod ? String(meta.encryptionMethod).toUpperCase() : '';
        if (meta.encrypted && method && method !== 'AES-128' && method !== 'NONE') {
          toast(errText('drm'), 'error');
          return;
        }
        await sendDownload({
          type: 'download-item',
          tabId: state.tabId,
          url: item.url,
          kind: 'hls',
          key: itemKey(item),
          hlsPlaylist: item.url,
          audioOnly: false,
          quality: item.quality || undefined,
          name: itemLabel(item),
          pageTitle: state.pageTitle || undefined,
        }, item);
        return;
      }

      const settings = state.settings || FALLBACK_SETTINGS;
      const hasAudioItems = state.items.some((it) => it && it.kind === 'audio');
      // «аудио в приоритете» имеет смысл только если в master-плейлисте реально есть
      // отдельные аудиодорожки; иначе берём видео-вариант и НЕ помечаем его как аудио.
      const hasAudioRendition = Array.isArray(meta.audio) && meta.audio.length > 0;
      const audioOnly = !!settings.musicFirst && !hasAudioItems && hasAudioRendition;
      let picked = null;
      if (MG && typeof MG.pickHlsVariant === 'function') {
        try {
          picked = MG.pickHlsVariant(meta, { quality: settings.preferredQuality, audioOnly });
        } catch (err) {
          picked = null;
        }
      }
      if (!picked && Array.isArray(meta.variants) && meta.variants.length) {
        picked = meta.variants[0];
      }
      if (!picked || typeof picked.url !== 'string' || !picked.url) {
        toast('Не удалось выбрать вариант потока', 'error');
        return;
      }
      // audioOnly:true шлём только когда реально выбрана аудиодорожка (type:'audio' без высоты).
      const isAudioTrack = picked.type === 'audio' && !picked.height;
      let quality;
      if (picked.height) quality = picked.height + 'p';
      else if (isAudioTrack) quality = 'аудио';
      else quality = picked.name || undefined;
      const payload = {
        type: 'download-item',
        tabId: state.tabId,
        url: item.url,
        kind: 'hls',
        key: itemKey(item),
        hlsPlaylist: picked.url,
        audioOnly: isAudioTrack,
        quality,
        name: itemLabel(item) || 'stream',
        pageTitle: state.pageTitle || undefined,
      };
      await sendDownload(payload, item);
    } finally {
      renderBest(state.items);
    }
  }

  /* ── Карточки: согласование с DOM ───────────────────────── */

  /**
   * Согласует DOM списка с entries вида [{ key, item }].
   * Ошибка на одной карточке логируется и не мешает остальным.
   */
  function reconcile(entries) {
    const list = Array.isArray(entries) ? entries.filter((entry) => entry && entry.item && entry.key !== undefined) : [];
    const wanted = new Set(list.map((entry) => entry.key));

    for (const [key, card] of Array.from(cards)) {
      if (!wanted.has(key)) {
        card.el.remove();
        cards.delete(key);
      }
    }

    let cursor = els.list.firstElementChild;
    for (const entry of list) {
      let card = cards.get(entry.key);
      try {
        if (!card) {
          card = createCard(entry.item);
          cards.set(entry.key, card);
          if (card.refs.toggle) {
            card.refs.toggle.addEventListener('click', (event) => {
              event.stopPropagation();
              toggleVariants(card, card.item);
            });
          }
        }
        updateCard(card, entry.item);
      } catch (err) {
        try { console.error('[Media Grab] Ошибка карточки ' + entry.key + ':', err); } catch (e) { /* консоль недоступна */ }
        if (!card) continue;
      }
      if (card.el === cursor) {
        cursor = cursor.nextElementSibling;
      } else {
        els.list.insertBefore(card.el, cursor);
        cursor = card.el.nextElementSibling;
      }
    }
  }

  /* ── События UI ─────────────────────────────────────────── */

  function setFilter(tab) {
    if (TAB_ORDER.indexOf(tab) === -1 || state.filter === tab) return;
    state.filter = tab;
    scheduleRender();
  }

  function openOptions() {
    try {
      if (typeof browser !== 'undefined' && browser && browser.runtime && typeof browser.runtime.openOptionsPage === 'function') {
        Promise.resolve(browser.runtime.openOptionsPage())
          .then(() => { try { window.close(); } catch (err) { /* окно уже закрыто */ } })
          .catch(() => toast('Не удалось открыть настройки', 'error'));
        return;
      }
    } catch (err) { /* ниже — тост */ }
    toast('Не удалось открыть настройки', 'error');
  }

  function bindUi() {
    els.btnOptions.addEventListener('click', openOptions);
    els.btnOptionsFooter.addEventListener('click', openOptions);

    els.tabs.addEventListener('click', (event) => {
      const target = event.target;
      const btn = target && typeof target.closest === 'function' ? target.closest('.tab') : null;
      if (!btn) return;
      setFilter(btn.dataset.tab);
    });

    els.tabs.addEventListener('keydown', (event) => {
      const idx = TAB_ORDER.indexOf(state.filter);
      let next = null;
      if (event.key === 'ArrowRight') next = (idx + 1) % TAB_ORDER.length;
      else if (event.key === 'ArrowLeft') next = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = TAB_ORDER.length - 1;
      if (next === null) return;
      event.preventDefault();
      setFilter(TAB_ORDER[next]);
      const btn = els.tabs.querySelector('[data-tab="' + TAB_ORDER[next] + '"]');
      if (btn) btn.focus();
    });

    els.searchInput.addEventListener('input', () => {
      state.query = els.searchInput.value.trim().toLowerCase();
      scheduleRender();
    });

    els.btnBest.addEventListener('click', () => { void onBestClick(); });

    els.list.addEventListener('keydown', (event) => {
      const target = event.target;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const nodes = Array.from(els.list.querySelectorAll('.card'));
        const idx = nodes.indexOf(target);
        if (idx === -1) return;
        const nextIdx = event.key === 'ArrowDown'
          ? Math.min(nodes.length - 1, idx + 1)
          : Math.max(0, idx - 1);
        if (nextIdx !== idx) {
          event.preventDefault();
          nodes[nextIdx].focus();
        }
        return;
      }
      if ((event.key === 'Enter' || event.key === ' ') && target && target.classList && target.classList.contains('card')) {
        event.preventDefault();
        const card = cards.get(target.dataset.key);
        if (card) void startDownloadForItem(card.item);
      }
    });

    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        try { window.close(); } catch (err) { /* окно уже закрыто */ }
      }
    });
  }

  function cleanup() {
    stopPolling();
    for (const timer of toastTimers) clearTimeout(timer);
    toastTimers.clear();
    state.statQueue.length = 0;
  }

  /* ── Старт ──────────────────────────────────────────────── */

  async function loadVersionLabel() {
    try {
      if (typeof browser !== 'undefined' && browser && browser.runtime && typeof browser.runtime.getManifest === 'function') {
        const manifest = browser.runtime.getManifest();
        if (manifest && manifest.version && els.versionLabel) els.versionLabel.textContent = 'v' + manifest.version;
      }
    } catch (err) { /* не критично */ }
  }

  async function init() {
    els.controls = $('controls');
    els.tabs = $('tabs');
    els.searchInput = $('search-input');
    els.btnBest = $('btn-best');
    els.bestSub = $('best-sub');
    els.bestHint = $('best-hint');
    els.list = $('media-list');
    els.filterEmpty = $('filter-empty');
    els.emptyState = $('empty-state');
    els.unavailable = $('unavailable');
    els.toasts = $('toasts');
    els.btnOptions = $('btn-options');
    els.btnOptionsFooter = $('btn-options-footer');
    els.versionLabel = $('version-label');

    window.addEventListener('unload', cleanup);
    window.addEventListener('pagehide', cleanup);

    bindUi();

    if (!MG) {
      toast('Не удалось загрузить lib/shared.js — часть функций может не работать', 'error', 6000);
    }

    await loadSettings();
    await resolveTabId();
    await loadVersionLabel();
    scheduleRender();

    await triggerScan();
    await sleep(INITIAL_SCAN_DELAY_MS);
    await loadMedia();
    startPolling();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { init().catch(() => {}); });
  } else {
    init().catch(() => {});
  }
})();
