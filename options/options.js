/*
 * Media Grab — логика страницы настроек.
 * Ключи настроек и MG.DEFAULTS/MG.normalizeSettings/MG.buildFilename — SPEC §5.1, §5.4, §9.
 */
(() => {
  'use strict';

  const MG = globalThis.MG || null;

  /** Резервная копия дефолтов — только если lib/shared.js не загрузился. */
  const FALLBACK_DEFAULTS = Object.freeze({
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

  const QUALITY_VALUES = ['best', '2160', '1440', '1080', '720', '480', '360'];
  const AUDIO_VALUES = ['any', 'mp3', 'm4a', 'ogg', 'opus', 'wav', 'flac'];
  const BOOL_KEYS = ['askWhereToSave', 'autoBest', 'musicFirst', 'showImages', 'showNetwork', 'notifications'];

  const LIMITS = Object.freeze({
    folder: 60,
    filenameTemplate: 100,
    minImageSize: { min: 32, max: 1024 },
  });

  const DEMO = Object.freeze({ name: 'video', domain: 'example.com', quality: '1080p', ext: 'mp4' });

  const SAVE_DEBOUNCE_MS = 150;
  const TOAST_MS = 2600;
  const MAX_TOASTS = 3;

  const els = {};
  const toastTimers = new Set();
  let saveTimer = null;
  let lastSaved = null;

  /* ── Утилиты ────────────────────────────────────────────── */

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showToast(text, type, ms) {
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

  function normalizeSettings(raw) {
    if (MG && typeof MG.normalizeSettings === 'function') {
      try {
        const res = MG.normalizeSettings(raw || {});
        if (res && typeof res === 'object') return { ...FALLBACK_DEFAULTS, ...res };
      } catch (err) { /* ниже — резервная нормализация */ }
    }
    return fallbackNormalize(raw);
  }

  /** Резервная нормализация (повторяет правила MG.normalizeSettings по SPEC §5.1). */
  function fallbackNormalize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = { ...FALLBACK_DEFAULTS };
    if (typeof src.folder === 'string') out.folder = sanitizeFolder(src.folder);
    for (const key of BOOL_KEYS) {
      if (typeof src[key] === 'boolean') out[key] = src[key];
    }
    if (QUALITY_VALUES.indexOf(src.preferredQuality) !== -1) out.preferredQuality = src.preferredQuality;
    if (AUDIO_VALUES.indexOf(src.preferredAudioFormat) !== -1) out.preferredAudioFormat = src.preferredAudioFormat;
    if (src.minImageSize !== undefined && src.minImageSize !== null && isFinite(Number(src.minImageSize))) {
      out.minImageSize = clampMinImageSize(src.minImageSize);
    }
    if (typeof src.filenameTemplate === 'string' && src.filenameTemplate.trim()) {
      out.filenameTemplate = sanitizeTemplate(src.filenameTemplate);
    }
    return out;
  }

  /**
   * Чистит папку сохранения так же, как MG.sanitizeFolder (lib/shared.js):
   * `\` → `/`, недопустимые символы убираются, сегменты `.`/`..` и пустые отбрасываются,
   * зарезервированные имена Windows получают префикс `_`, итог ≤ 60 символов.
   */
  function sanitizeFolder(value) {
    let text = String(value === undefined || value === null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, '');
    text = text.replace(/\\/g, '/').replace(/[<>:"|?*]/g, '').trim();
    const parts = [];
    for (const rawSeg of text.split('/')) {
      let seg = rawSeg.trim();
      if (!seg || seg === '.' || seg === '..') continue;
      seg = seg.replace(/^\.+/, '').replace(/\.+$/, '').trim();
      if (!seg) continue;
      if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(seg)) seg = '_' + seg;
      parts.push(seg);
    }
    let out = parts.join('/');
    if (out.length > LIMITS.folder) out = out.slice(0, LIMITS.folder).replace(/[\s/]+$/, '');
    return out;
  }

  function sanitizeTemplate(value) {
    const text = String(value === undefined || value === null ? '' : value)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim();
    return text.slice(0, LIMITS.filenameTemplate);
  }

  function clampMinImageSize(value) {
    let n = Number(value);
    if (!isFinite(n)) n = FALLBACK_DEFAULTS.minImageSize;
    n = Math.round(n);
    if (n < LIMITS.minImageSize.min) n = LIMITS.minImageSize.min;
    if (n > LIMITS.minImageSize.max) n = LIMITS.minImageSize.max;
    return n;
  }

  /* ── Форма ──────────────────────────────────────────────── */

  function collectSettings() {
    const raw = {
      folder: sanitizeFolder(els.folder.value),
      askWhereToSave: !!els.askWhereToSave.checked,
      filenameTemplate: sanitizeTemplate(els.filenameTemplate.value),
      autoBest: !!els.autoBest.checked,
      preferredQuality: els.preferredQuality.value,
      preferredAudioFormat: els.preferredAudioFormat.value,
      musicFirst: !!els.musicFirst.checked,
      showImages: !!els.showImages.checked,
      showNetwork: !!els.showNetwork.checked,
      minImageSize: clampMinImageSize(els.minImageSize.value),
      notifications: !!els.notifications.checked,
    };
    return normalizeSettings(raw);
  }

  function applySettings(settings) {
    const s = { ...FALLBACK_DEFAULTS, ...(settings || {}) };
    els.folder.value = typeof s.folder === 'string' ? s.folder : FALLBACK_DEFAULTS.folder;
    els.askWhereToSave.checked = !!s.askWhereToSave;
    els.filenameTemplate.value = typeof s.filenameTemplate === 'string' ? s.filenameTemplate : FALLBACK_DEFAULTS.filenameTemplate;
    els.autoBest.checked = !!s.autoBest;
    els.preferredQuality.value = QUALITY_VALUES.indexOf(s.preferredQuality) !== -1 ? s.preferredQuality : 'best';
    els.preferredAudioFormat.value = AUDIO_VALUES.indexOf(s.preferredAudioFormat) !== -1 ? s.preferredAudioFormat : 'any';
    els.musicFirst.checked = !!s.musicFirst;
    els.showImages.checked = !!s.showImages;
    els.showNetwork.checked = !!s.showNetwork;
    els.minImageSize.value = String(clampMinImageSize(s.minImageSize));
    els.notifications.checked = !!s.notifications;
    updateDependentFields();
    updatePreview();
  }

  function updateDependentFields() {
    if (!els.minImageSize) return;
    const disabled = !els.showImages.checked;
    els.minImageSize.disabled = disabled;
    if (els.rowMinImageSize) els.rowMinImageSize.classList.toggle('is-disabled', disabled);
  }

  function updatePreview() {
    if (!els.filenamePreview) return;
    const template = sanitizeTemplate(els.filenameTemplate.value) || FALLBACK_DEFAULTS.filenameTemplate;
    let name = '';
    if (MG && typeof MG.buildFilename === 'function') {
      try {
        name = MG.buildFilename({
          name: DEMO.name,
          domain: DEMO.domain,
          quality: DEMO.quality,
          ext: DEMO.ext,
          template,
          date: new Date(),
        });
      } catch (err) {
        name = '';
      }
    }
    if (!name || typeof name !== 'string') name = fallbackBuildFilename(template, DEMO);
    els.filenamePreview.textContent = name;
  }

  /** Резервная сборка имени — только для живого примера, если MG.buildFilename недоступен. */
  function fallbackBuildFilename(template, demo) {
    const now = new Date();
    const date = now.getFullYear()
      + '-' + String(now.getMonth() + 1).padStart(2, '0')
      + '-' + String(now.getDate()).padStart(2, '0');
    let out = String(template || '');
    out = out
      .split('{name}').join(demo.name)
      .split('{quality}').join(demo.quality)
      .split('{domain}').join(demo.domain)
      .split('{date}').join(date);
    out = out
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/_+/g, '_')
      .replace(/^[\s_.]+|[\s_.]+$/g, '');
    if (!out) out = demo.name;
    if (!/\.[A-Za-z0-9]{1,6}$/.test(out)) out += '.' + demo.ext;
    return out;
  }

  function canonicalizeField(node) {
    if (!node || !node.id) return;
    if (node.id === 'folder') {
      const clean = sanitizeFolder(node.value);
      if (clean !== node.value) node.value = clean;
    } else if (node.id === 'filenameTemplate') {
      const clean = sanitizeTemplate(node.value);
      if (clean !== node.value) node.value = clean;
    } else if (node.id === 'minImageSize') {
      const clean = String(clampMinImageSize(node.value));
      if (clean !== node.value) node.value = clean;
    }
  }

  /* ── Сохранение ─────────────────────────────────────────── */

  async function persist(settings, message, force, silent) {
    const json = JSON.stringify(settings);
    if (!force && json === lastSaved) return;
    lastSaved = json;
    try {
      if (typeof browser === 'undefined' || !browser || !browser.storage || !browser.storage.local) {
        throw new Error('storage-unavailable');
      }
      await browser.storage.local.set({ settings });
      if (!silent) showToast(message || 'Сохранено', 'success');
    } catch (err) {
      lastSaved = null;
      if (!silent) showToast('Не удалось сохранить настройки', 'error');
    }
  }

  function scheduleSave() {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void persist(collectSettings());
    }, SAVE_DEBOUNCE_MS);
  }

  /** Немедленно сохраняет отложенное debounce-изменение (при закрытии/уходе со страницы), без тоста. */
  function flushPendingSave() {
    if (saveTimer === null) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    void persist(collectSettings(), undefined, false, true);
  }

  /* ── События ────────────────────────────────────────────── */

  function onFormInput(event) {
    const target = event.target;
    if (!target || !target.id) return;
    if (target.id === 'filenameTemplate') updatePreview();
    if (target.id === 'showImages') updateDependentFields();
    scheduleSave();
  }

  function onFormChange(event) {
    const target = event.target;
    if (!target || !target.id) return;
    canonicalizeField(target);
    if (target.id === 'filenameTemplate' || target.id === 'minImageSize') updatePreview();
    updateDependentFields();
    scheduleSave();
  }

  function onTokenClick(event) {
    const target = event.target;
    const button = target && typeof target.closest === 'function' ? target.closest('.token') : null;
    if (!button) return;
    const token = button.dataset.token || '';
    if (!token) return;
    insertAtCursor(els.filenameTemplate, token);
    els.filenameTemplate.focus();
    updatePreview();
    scheduleSave();
  }

  function insertAtCursor(input, text) {
    const value = input.value;
    const start = typeof input.selectionStart === 'number' ? input.selectionStart : value.length;
    const end = typeof input.selectionEnd === 'number' ? input.selectionEnd : value.length;
    const next = (value.slice(0, start) + text + value.slice(end)).slice(0, LIMITS.filenameTemplate);
    input.value = next;
    const pos = Math.min(start + text.length, next.length);
    try {
      input.setSelectionRange(pos, pos);
    } catch (err) { /* не критично */ }
  }

  function openConfirm() {
    if (!els.resetConfirm) return;
    els.resetConfirm.hidden = false;
    if (els.btnReset) els.btnReset.hidden = true;
    if (els.btnResetCancel) els.btnResetCancel.focus();
  }

  function cancelConfirm() {
    if (!els.resetConfirm) return;
    els.resetConfirm.hidden = true;
    if (els.btnReset) {
      els.btnReset.hidden = false;
      els.btnReset.focus();
    }
  }

  async function confirmReset() {
    if (els.resetConfirm) els.resetConfirm.hidden = true;
    if (els.btnReset) els.btnReset.hidden = false;
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    const defaults = normalizeSettings({});
    applySettings(defaults);
    await persist(defaults, 'Настройки сброшены', true);
    if (els.btnReset) els.btnReset.focus();
  }

  function bindEvents() {
    els.form.addEventListener('input', onFormInput);
    els.form.addEventListener('change', onFormChange);
    els.form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (saveTimer !== null) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      void persist(collectSettings());
    });

    if (els.btnReset) els.btnReset.addEventListener('click', openConfirm);
    if (els.btnResetConfirm) els.btnResetConfirm.addEventListener('click', () => { void confirmReset(); });
    if (els.btnResetCancel) els.btnResetCancel.addEventListener('click', cancelConfirm);
    if (els.tokenChips) els.tokenChips.addEventListener('click', onTokenClick);

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (els.resetConfirm && !els.resetConfirm.hidden) {
        event.preventDefault();
        cancelConfirm();
      }
    });
  }

  function cleanup() {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    for (const timer of toastTimers) clearTimeout(timer);
    toastTimers.clear();
  }

  /* ── Старт ──────────────────────────────────────────────── */

  function cacheEls() {
    els.form = $('settings-form');
    els.folder = $('folder');
    els.askWhereToSave = $('askWhereToSave');
    els.filenameTemplate = $('filenameTemplate');
    els.tokenChips = $('token-chips');
    els.filenamePreview = $('filename-preview');
    els.autoBest = $('autoBest');
    els.preferredQuality = $('preferredQuality');
    els.preferredAudioFormat = $('preferredAudioFormat');
    els.musicFirst = $('musicFirst');
    els.showImages = $('showImages');
    els.showNetwork = $('showNetwork');
    els.minImageSize = $('minImageSize');
    els.rowMinImageSize = $('row-minImageSize');
    els.notifications = $('notifications');
    els.btnReset = $('btn-reset');
    els.resetConfirm = $('reset-confirm');
    els.btnResetConfirm = $('btn-reset-confirm');
    els.btnResetCancel = $('btn-reset-cancel');
    els.toasts = $('toasts');
    els.versionLabel = $('version-label');
  }

  function showVersion() {
    try {
      if (typeof browser !== 'undefined' && browser && browser.runtime && typeof browser.runtime.getManifest === 'function') {
        const manifest = browser.runtime.getManifest();
        if (manifest && manifest.version && els.versionLabel) els.versionLabel.textContent = 'v' + manifest.version;
      }
    } catch (err) { /* не критично */ }
  }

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
    const settings = normalizeSettings(raw);
    applySettings(settings);
    lastSaved = JSON.stringify(settings);
  }

  function init() {
    cacheEls();
    bindEvents();
    showVersion();
    // Закрытие вкладки/уход со страницы: не теряем отложенное debounce-сохранение.
    window.addEventListener('pagehide', flushPendingSave);
    window.addEventListener('beforeunload', flushPendingSave);
    window.addEventListener('unload', cleanup);

    if (!MG) {
      showToast('Не удалось загрузить lib/shared.js — используются резервные значения', 'error', 6000);
    }

    loadSettings().catch(() => {
      applySettings(normalizeSettings(null));
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
