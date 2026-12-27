/* Media Grab — content/media-scanner.js
 * Сканер медиа на странице: <video>/<audio>/<source>, <img>+srcset, <picture>,
 * ссылки на прямые файлы, CSS-фоны, постеры.
 * Чистое ядро — MG.scanDocument(doc, opts), его можно гонять в jsdom.
 * Обвязка (сообщения фону, триггеры, download-blob) работает только в расширении.
 */
(function () {
  'use strict';

  const MG = globalThis.MG;
  if (!MG) return;

  const MAX_ITEMS = 400;       // лимит элементов с одной страницы/фрейма
  const MAX_BG = 150;          // лимит кандидатов из CSS-фонов
  const MAX_BG_SCAN = 600;     // сколько уникальных фоновых URL вообще просматриваем
  const MAX_ELEMENTS_FOR_STYLE = 1200; // сколько элементов обходим ради getComputedStyle (только глубокий скан)
  const DEEP_SCAN_MIN_INTERVAL_MS = 5000; // глубокий скан (с CSS-фонами) — не чаще раза в 5 с
  const SEND_DEBOUNCE_MS = 400;
  const MUTATION_DEBOUNCE_MS = 1000;
  const MUTATION_LIMIT = 5000;

  const BAD_SCHEME = /^(data|javascript|about|moz-extension|vbscript|chrome|resource):/i;
  const BLOB_SCHEME = /^blob:/i;

  // ── Чистое ядро ──────────────────────────────────────────────────────────

  /**
   * Собирает медиа-элементы документа.
   * opts.deep (по умолчанию true) — глубокий скан: дополнительно обходит элементы ради
   * вычисленных CSS-фонов (getComputedStyle). Быстрый скан (deep:false) — только DOM:
   * video/audio/source/img/picture/a[href] и style-атрибуты.
   * → [{ url, kind, mime?, quality?, height?, width?, poster?, fromElement: true, name?, frameUrl?, isBlob? }]
   */
  function scanDocument(doc, opts) {
    const items = [];
    const seen = new Set();
    if (!doc || typeof doc.querySelectorAll !== 'function') return items;

    const o = opts && typeof opts === 'object' ? opts : {};
    const deep = o.deep !== false;
    let minImageSize = Number(o.minImageSize);
    if (!Number.isFinite(minImageSize) || minImageSize < 0) minImageSize = MG.DEFAULTS.minImageSize;

    let baseUrl = '';
    try { baseUrl = doc.baseURI || (doc.location && doc.location.href) || ''; } catch (e) { baseUrl = ''; }
    let frameUrl;
    try {
      const href = doc.location && doc.location.href;
      if (href && href !== 'about:blank') frameUrl = href;
    } catch (e) { frameUrl = undefined; }

    // Приводим адрес к абсолютному http(s)/blob; пустое → '' (элемент пропускаем).
    function absUrl(raw) {
      if (typeof raw !== 'string') return '';
      const s = raw.trim();
      if (!s) return '';
      if (BAD_SCHEME.test(s) || BLOB_SCHEME.test(s)) return s;
      if (/^https?:\/\//i.test(s)) return s;
      if (s.indexOf('//') === 0) {
        try { return new URL(s, 'https://localhost').href; } catch (e) { return ''; }
      }
      if (!baseUrl) return '';
      try { return new URL(s, baseUrl).href; } catch (e) { return ''; }
    }

    function push(item) {
      if (!item || typeof item.url !== 'string') return;
      const url = MG.normalizeUrl(item.url);
      if (!url) return;
      if (BAD_SCHEME.test(url)) return;
      if (BLOB_SCHEME.test(url) && !item.isBlob) return;
      if (seen.has(url)) return;
      if (items.length >= MAX_ITEMS) return;
      seen.add(url);
      const out = {};
      for (const k of Object.keys(item)) {
        const v = item[k];
        if (v === undefined || v === null || v === '') continue;
        out[k] = v;
      }
      out.url = url;
      out.fromElement = true;
      if (frameUrl && !out.frameUrl) out.frameUrl = frameUrl;
      items.push(out);
    }

    function attrNum(el, name) {
      let v = null;
      try { v = el.getAttribute(name); } catch (e) { v = null; }
      const n = parseFloat(v);
      return Number.isFinite(n) && n > 0 ? n : 0;
    }

    function addMedia(urlRaw, kindHint, extra) {
      const raw = typeof urlRaw === 'string' ? urlRaw.trim() : '';
      if (!raw) return;
      const abs = absUrl(raw);
      if (!abs) return;
      if (BLOB_SCHEME.test(abs)) {
        push(Object.assign({}, extra, { url: abs, kind: kindHint, isBlob: true }));
        return;
      }
      const info = MG.classifyUrl(abs);
      if (info && (info.kind === 'video' || info.kind === 'audio')) {
        push(Object.assign({}, extra, { url: abs, kind: info.kind }));
        return;
      }
      push(Object.assign({}, extra, { url: abs, kind: kindHint }));
    }

    // 1. <video> и <audio>: собственный src, <source>, постер; blob: помечаем isBlob
    const mediaEls = Array.prototype.slice.call(doc.querySelectorAll('video, audio'));
    for (const el of mediaEls) {
      let srcObject = null;
      try { srcObject = el.srcObject || null; } catch (e) { srcObject = null; }
      if (srcObject) continue; // MediaSource/MediaStream — скачать нельзя, ничего не добавляем

      const tag = String(el.tagName || '').toLowerCase();
      const baseKind = tag === 'audio' ? 'audio' : 'video';
      const ownWidth = baseKind === 'video' ? (Number(el.videoWidth) || attrNum(el, 'width')) : 0;
      const ownHeight = baseKind === 'video' ? (Number(el.videoHeight) || attrNum(el, 'height')) : 0;

      const own = el.currentSrc || el.src || el.getAttribute('src') || el.getAttribute('data-src') || '';
      if (own) {
        const ownAbs = absUrl(own) || own;
        const extra = {};
        if (ownWidth > 0) extra.width = ownWidth;
        if (ownHeight > 0) {
          extra.height = ownHeight;
          extra.quality = ownHeight + 'p';
        }
        const q = extra.quality || MG.guessQualityFromUrl(ownAbs) || undefined;
        if (q) extra.quality = q;
        addMediaItemWithMime(own, baseKind, extra, '');
      }

      const sources = Array.prototype.slice.call(el.querySelectorAll('source'));
      for (const s of sources) {
        const sRaw = s.src || s.getAttribute('src') || s.getAttribute('data-src') || '';
        if (!sRaw) continue;
        const sAbs = absUrl(sRaw) || sRaw;
        const type = (s.getAttribute('type') || '').trim();
        const kindFromMime = type ? MG.mimeToKind(type) : null;
        const kindHint = (kindFromMime === 'video' || kindFromMime === 'audio') ? kindFromMime : baseKind;

        const label = s.getAttribute('data-quality') || s.getAttribute('data-res') || s.getAttribute('data-label') || s.getAttribute('label') || '';
        let width = ownWidth;
        let height = ownHeight;
        const res = (s.getAttribute('data-res') || '').trim();
        const rw = /^(\d{2,5})\s*[x×]\s*(\d{2,5})$/i.exec(res);
        if (rw) {
          width = Number(rw[1]) || width;
          height = Number(rw[2]) || height;
        } else if (/^\d{3,4}$/.test(res)) {
          const hh = Number(res);
          if (hh >= 144 && hh <= 4320) height = hh;
        }

        const extra = {};
        if (width > 0) extra.width = width;
        if (height > 0) extra.height = height;
        const quality = MG.guessQuality(label) || MG.guessQualityFromUrl(sAbs) || (height > 0 ? height + 'p' : '') || undefined;
        if (quality) extra.quality = quality;
        const name = (s.getAttribute('data-title') || s.getAttribute('label') || '').trim();
        if (name && name.length <= 100) extra.name = name;
        addMediaItemWithMime(sRaw, kindHint, extra, type);
      }

      // постер видео — отдельная картинка
      if (baseKind === 'video') {
        const posterRaw = el.poster || el.getAttribute('poster') || '';
        if (posterRaw) {
          const posterAbs = absUrl(posterRaw);
          if (posterAbs && /^https?:\/\//i.test(posterAbs)) push({ url: posterAbs, kind: 'image' });
        }
      }
    }

    function addMediaItemWithMime(urlRaw, kindHint, extra, mime) {
      const ex = Object.assign({}, extra);
      if (mime) ex.mime = mime;
      addMedia(urlRaw, kindHint, ex);
    }

    // 2. <img>: currentSrc/src, лучший из srcset, data-src/data-original/data-lazy-src
    const imgEls = Array.prototype.slice.call(doc.querySelectorAll('img'));
    for (const img of imgEls) {
      const w = Number(img.naturalWidth) || Number(img.width) || attrNum(img, 'width');
      const h = Number(img.naturalHeight) || Number(img.height) || attrNum(img, 'height');
      const alt = (img.getAttribute('alt') || '').trim();

      const candidates = [];
      const cur = img.currentSrc || '';
      if (cur) candidates.push(cur);
      const srcset = img.getAttribute('srcset') || '';
      if (srcset) {
        const best = MG.pickSrcset(srcset);
        if (best) candidates.push(best);
      }
      const srcAttr = img.getAttribute('src') || '';
      if (srcAttr) candidates.push(srcAttr);
      for (const attr of ['data-src', 'data-original', 'data-lazy-src']) {
        const v = img.getAttribute(attr);
        if (v) candidates.push(v);
      }

      const uniq = [];
      for (const c of candidates) {
        const a = absUrl(c);
        if (a && uniq.indexOf(a) === -1) uniq.push(a);
      }

      for (const a of uniq) {
        if (/^data:/i.test(a) || BLOB_SCHEME.test(a)) continue;
        const info = MG.classifyUrl(a);
        const isGif = (info && info.ext === 'gif');
        if (!MG.passesImageSize(w, h, minImageSize, isGif)) continue;
        const extra = { kind: 'image' };
        if (w > 0) extra.width = w;
        if (h > 0) extra.height = h;
        if (alt && alt.length <= 100) extra.name = alt;
        push(Object.assign({}, extra, { url: a, kind: 'image' }));
      }
    }

    // 3. <picture> > <source>
    const picSources = Array.prototype.slice.call(doc.querySelectorAll('picture source'));
    for (const s of picSources) {
      const candidates = [];
      const srcset = s.getAttribute('srcset') || '';
      if (srcset) {
        const best = MG.pickSrcset(srcset);
        if (best) candidates.push(best);
      }
      const srcAttr = s.getAttribute('src') || '';
      if (srcAttr) candidates.push(srcAttr);
      for (const c of candidates) {
        const a = absUrl(c);
        if (!a || /^data:/i.test(a) || BLOB_SCHEME.test(a)) continue;
        push({ url: a, kind: 'image' });
      }
    }

    // 4. <a href="..."> с прямым медиа-расширением
    const links = Array.prototype.slice.call(doc.querySelectorAll('a[href]'));
    for (const a of links) {
      const href = a.getAttribute('href');
      if (!href) continue;
      const abs = absUrl(href);
      if (!abs) continue;
      const info = MG.classifyUrl(abs);
      if (!info) continue;
      const extra = { kind: info.kind };
      const dl = (a.getAttribute('download') || '').trim();
      if (dl) {
        const nm = MG.guessNameFromUrl(dl) || MG.sanitizeFilename(dl, 100);
        if (nm) extra.name = nm;
      }
      push(Object.assign({}, extra, { url: abs, kind: info.kind }));
    }

    // 5. CSS-фон: style-атрибут + вычисленный background-image (только http(s) и kind:'image').
    //    Это «глубокий» скан: на частых пересканированиях (мутации, play, visibilitychange) пропускаем.
    if (deep) {
      const bgSeen = new Set();
      let bgCount = 0;

      const collectBgUrls = (cssText) => {
        if (!cssText || bgCount >= MAX_BG || bgSeen.size >= MAX_BG_SCAN) return;
        const re = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
        let m;
        while ((m = re.exec(cssText)) !== null) {
          if (bgCount >= MAX_BG || bgSeen.size >= MAX_BG_SCAN) break;
          const raw = (m[2] || '').trim();
          if (!raw) continue;
          const abs = absUrl(raw);
          if (!abs || !/^https?:\/\//i.test(abs)) continue;
          if (bgSeen.has(abs)) continue;
          bgSeen.add(abs);
          const info = MG.classifyUrl(abs);
          if (!info || info.kind !== 'image') continue;
          bgCount++;
          push({ url: abs, kind: 'image' });
        }
      };

      const styled = Array.prototype.slice.call(doc.querySelectorAll('[style]'));
      for (const el of styled) {
        if (bgCount >= MAX_BG) break;
        const st = el.getAttribute('style') || '';
        if (!st || !/url\s*\(/i.test(st)) continue;
        if (!/background/i.test(st)) continue;
        collectBgUrls(st);
      }

      let docWin = null;
      try { docWin = doc.defaultView; } catch (e) { docWin = null; }
      if (docWin && typeof docWin.getComputedStyle === 'function' && bgCount < MAX_BG) {
        let all = null;
        try { all = doc.querySelectorAll('*'); } catch (e) { all = null; }
        if (all) {
          const limit = Math.min(all.length, MAX_ELEMENTS_FOR_STYLE);
          for (let i = 0; i < limit && bgCount < MAX_BG; i++) {
            const el = all[i];
            const tag = String(el.tagName || '').toLowerCase();
            if (tag === 'script' || tag === 'style' || tag === 'head' || tag === 'meta' || tag === 'link' || tag === 'title' || tag === 'noscript') continue;
            let cs = null;
            try { cs = docWin.getComputedStyle(el); } catch (e) { cs = null; }
            if (!cs) continue;
            let bi = '';
            try { bi = cs.backgroundImage || cs.getPropertyValue('background-image') || ''; } catch (e) { bi = ''; }
            if (!bi || bi === 'none' || bi.indexOf('url(') === -1) continue;
            collectBgUrls(bi);
          }
        }
      }
    }

    return items;
  }

  MG.scanDocument = scanDocument;

  // ── Обвязка расширения (в Node не выполняется) ───────────────────────────

  const hasRuntime = typeof browser !== 'undefined' && browser && browser.runtime && browser.runtime.id;
  if (hasRuntime && typeof document !== 'undefined' && typeof location !== 'undefined') {
    try {
      initContentScript();
    } catch (e) {
      // страница может быть в необычном состоянии — молча выходим
    }
  }

  function initContentScript() {
    // Сканируем только HTML/XHTML-документы (PDF, XML, картинки — пропускаем).
    const contentType = String(document.contentType || '').toLowerCase();
    if (contentType && contentType !== 'text/html' && contentType !== 'application/xhtml+xml') return;

    let settings = Object.assign({}, MG.DEFAULTS);
    let sendTimer = null;
    let pendingSend = false;
    let mutObserver = null;
    let mutTimer = null;
    let mutCount = 0;
    let lastDeepScanAt = 0;
    let lastDeepItems = null;

    /**
     * Скан страницы. deep=true — с CSS-фонами (getComputedStyle), но не чаще раза в 5 с
     * (исключение — force=true: явный запрос от popup); быстрое пересканирование (мутации,
     * play, visibilitychange) идёт с deep=false и сохраняет картинки из последнего глубокого
     * скана, чтобы CSS-фоны не пропадали из списка между глубокими сканами.
     */
    function runScan(deep, force) {
      let useDeep = !!deep;
      if (useDeep) {
        const now = Date.now();
        if (!force && now - lastDeepScanAt < DEEP_SCAN_MIN_INTERVAL_MS) useDeep = false;
        else lastDeepScanAt = now;
      }
      let items;
      try {
        items = scanDocument(document, { minImageSize: settings.minImageSize, deep: useDeep });
      } catch (e) {
        return [];
      }
      if (useDeep) {
        lastDeepItems = items;
        return items;
      }
      if (lastDeepItems && lastDeepItems.length) {
        const seen = new Set(items.map((it) => MG.normalizeUrl(it && it.url)));
        for (const it of lastDeepItems) {
          if (!it || it.kind !== 'image') continue;
          const key = MG.normalizeUrl(it.url);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          items.push(it);
        }
      }
      return items;
    }

    function sendFrameMediaNow(items, deep) {
      const list = items || runScan(!!deep);
      try {
        const p = browser.runtime.sendMessage({
          type: 'frame-media',
          frameUrl: location.href,
          title: document.title || '',
          items: list
        });
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (e) {
        // фон мог уснуть или расширение обновляется — это нормально
      }
      return list;
    }

    // Отправка с дебаунсом 400 мс; скан быстрый (без CSS-фонов)
    function sendFrameMedia() {
      if (pendingSend) return;
      pendingSend = true;
      sendTimer = setTimeout(() => {
        pendingSend = false;
        sendTimer = null;
        sendFrameMediaNow(null, false);
      }, SEND_DEBOUNCE_MS);
    }
    MG.sendFrameMedia = sendFrameMedia;

    function loadSettings() {
      try {
        return Promise.resolve(browser.storage.local.get('settings')).then((res) => {
          settings = MG.normalizeSettings(res && res.settings);
        }).catch(() => {});
      } catch (e) {
        return Promise.resolve();
      }
    }

    function stopObserver() {
      if (mutObserver) {
        try { mutObserver.disconnect(); } catch (e) { /* уже отключён */ }
        mutObserver = null;
      }
      if (mutTimer) {
        clearTimeout(mutTimer);
        mutTimer = null;
      }
    }

    function startObserver() {
      if (typeof MutationObserver === 'undefined' || !document.documentElement) return;
      try {
        mutObserver = new MutationObserver(() => {
          mutCount++;
          if (mutCount > MUTATION_LIMIT) {
            stopObserver();
            return;
          }
          if (mutTimer) return;
          mutTimer = setTimeout(() => {
            mutTimer = null;
            sendFrameMedia();
          }, MUTATION_DEBOUNCE_MS);
        });
        mutObserver.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['src', 'srcset', 'data-src', 'poster']
        });
      } catch (e) {
        mutObserver = null;
      }
    }

    function isMseBlob(url) {
      try {
        const els = document.querySelectorAll('video, audio');
        for (const el of els) {
          if (!el.srcObject) continue;
          if (el.src === url || el.currentSrc === url) return true;
        }
      } catch (e) { /* ignore */ }
      return false;
    }

    /**
     * Настоящий Blob читается, а ссылка от MediaSource — нет. Так MSE отличается от обычного blob.
     * Читаем только первый чанк стрима (весь Blob в память не тянем) и сразу отменяем чтение.
     */
    async function blobIsReadable(url) {
      let res;
      try {
        res = await fetch(url);
      } catch (e) {
        return false;
      }
      if (!res) return false;
      try {
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          try {
            const chunk = await reader.read();
            if (!chunk || chunk.done || !chunk.value || chunk.value.byteLength === 0) return false;
            return true;
          } finally {
            try {
              const p = reader.cancel();
              if (p && typeof p.catch === 'function') p.catch(() => {});
            } catch (e) { /* поток уже закрыт */ }
          }
        }
        // Фолбэк: поток недоступен — читаем Blob целиком
        const blob = await res.blob();
        return !!blob && blob.size > 0;
      } catch (e) {
        return false;
      }
    }

    async function handleDownloadBlob(msg) {
      const url = typeof msg.url === 'string' ? msg.url.trim() : '';
      if (!BLOB_SCHEME.test(url)) return { ok: false, error: 'Только blob-ссылки' };
      const filename = MG.sanitizeFilename(msg.filename, 150) || 'media';
      if (isMseBlob(url)) return { ok: false, error: MG.ERRORS.blobMse };
      if (!(await blobIsReadable(url))) return { ok: false, error: MG.ERRORS.blobMse };
      try {
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.rel = 'noopener';
        a.style.display = 'none';
        const parent = document.body || document.documentElement;
        if (!parent) return { ok: false, error: MG.ERRORS.unknown };
        parent.appendChild(a);
        a.click();
        setTimeout(() => {
          try { a.remove(); } catch (e) { /* уже удалён */ }
        }, 200);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e || MG.ERRORS.unknown) };
      }
    }

    // Сообщения от попапа/фона (tabs.sendMessage)
    browser.runtime.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== 'object') return undefined;
      if (msg.type === 'scan') {
        // явный запрос от popup — глубокий скан (с CSS-фонами), но не чаще раза в 5 с
        const items = runScan(true, true);
        sendFrameMediaNow(items, false);
        return Promise.resolve({ ok: true, count: items.length });
      }
      if (msg.type === 'download-blob') {
        return handleDownloadBlob(msg);
      }
      return undefined;
    });

    // Триггеры пересканирования
    function trigger() { sendFrameMedia(); }

    document.addEventListener('DOMContentLoaded', trigger, true);
    window.addEventListener('load', trigger, true);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') trigger();
    }, true);
    for (const ev of ['play', 'loadstart', 'loadedmetadata']) {
      document.addEventListener(ev, trigger, true);
    }

    try {
      browser.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes || !changes.settings) return;
        settings = MG.normalizeSettings(changes.settings.newValue);
        trigger();
      });
    } catch (e) { /* storage.session/local недоступен — не критично */ }

    loadSettings().then(() => {
      // Первый скан (run_at: document_idle) — глубокий, с CSS-фонами; дальше наблюдатель за DOM
      sendFrameMediaNow(null, true);
      startObserver();
    });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = MG;
})();
