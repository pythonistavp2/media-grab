/* Media Grab — lib/shared.js
 * Чистые вспомогательные функции и общие константы (namespace MG).
 * Подключается классическим скриптом в background, content script, popup и options.
 * На верхнем уровне нет обращений к browser/window/document, поэтому файл
 * спокойно загружается и в Node (через module.exports = MG).
 */
(function () {
  'use strict';

  const MG = {};

  MG.VERSION = '1.0.0';

  // ── Расширения и MIME ────────────────────────────────────────────────────

  const VIDEO_EXTS = ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv', 'avi', 'flv', '3gp'];
  const AUDIO_EXTS = ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba'];
  const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp'];
  const HLS_EXTS = ['m3u8'];

  const EXT_KIND = Object.create(null);
  VIDEO_EXTS.forEach((e) => { EXT_KIND[e] = 'video'; });
  AUDIO_EXTS.forEach((e) => { EXT_KIND[e] = 'audio'; });
  IMAGE_EXTS.forEach((e) => { EXT_KIND[e] = 'image'; });
  HLS_EXTS.forEach((e) => { EXT_KIND[e] = 'hls'; });

  const MIME_EXT = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/ogg': 'ogv',
    'video/quicktime': 'mov',
    'video/x-m4v': 'm4v',
    'video/x-matroska': 'mkv',
    'video/mp2t': 'ts',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/wave': 'wav',
    'audio/vnd.wave': 'wav',
    'audio/flac': 'flac',
    'audio/x-flac': 'flac',
    'audio/aac': 'aac',
    'audio/webm': 'weba',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/bmp': 'bmp',
    'application/vnd.apple.mpegurl': 'm3u8',
    'application/x-mpegurl': 'm3u8',
    'audio/mpegurl': 'm3u8',
    'audio/x-mpegurl': 'm3u8'
  };

  const QUALITY_STEPS = [240, 360, 480, 720, 1080, 1440, 2160];
  const QUALITY_CHOICES = ['best', '2160', '1440', '1080', '720', '480', '360'];
  const AUDIO_FORMATS = ['any', 'mp3', 'm4a', 'ogg', 'opus', 'wav', 'flac'];

  // ── Настройки ────────────────────────────────────────────────────────────

  const DEFAULTS = Object.freeze({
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
    filenameTemplate: '{name}_{quality}'
  });
  MG.DEFAULTS = DEFAULTS;

  const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

  /** Папка сохранения: без «..», ведущих слэшей, двоеточий и управляющих символов. */
  function sanitizeFolder(folder) {
    if (typeof folder !== 'string') return '';
    const cleaned = folder.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/\\/g, '/').trim();
    const parts = [];
    for (const rawSeg of cleaned.split('/')) {
      let seg = rawSeg.trim();
      if (!seg || seg === '.' || seg === '..') continue;
      seg = seg.replace(/^\.+/, '').replace(/\.+$/, '').trim();
      if (!seg) continue;
      if (WINDOWS_RESERVED.test(seg)) seg = '_' + seg;
      parts.push(seg);
    }
    let out = parts.join('/');
    if (out.length > 60) out = out.slice(0, 60).replace(/[\s/]+$/, '');
    return out;
  }
  MG.sanitizeFolder = sanitizeFolder;

  /** Приводит произвольный объект настроек к полному и валидному виду. */
  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const out = {};

    out.folder = typeof src.folder === 'string' ? sanitizeFolder(src.folder) : DEFAULTS.folder;

    const bool = (key) => (typeof src[key] === 'boolean' ? src[key] : DEFAULTS[key]);
    out.askWhereToSave = bool('askWhereToSave');
    out.autoBest = bool('autoBest');

    let pq = src.preferredQuality;
    if (typeof pq === 'number' && Number.isFinite(pq)) pq = String(pq);
    if (typeof pq === 'string') pq = pq.trim().toLowerCase();
    out.preferredQuality = QUALITY_CHOICES.indexOf(pq) >= 0 ? pq : DEFAULTS.preferredQuality;

    out.musicFirst = bool('musicFirst');

    let af = typeof src.preferredAudioFormat === 'string' ? src.preferredAudioFormat.trim().toLowerCase() : '';
    out.preferredAudioFormat = AUDIO_FORMATS.indexOf(af) >= 0 ? af : DEFAULTS.preferredAudioFormat;

    out.showImages = bool('showImages');

    let min = Number(src.minImageSize);
    if (!Number.isFinite(min)) min = DEFAULTS.minImageSize;
    min = Math.round(min);
    if (min < 32) min = 32;
    if (min > 1024) min = 1024;
    out.minImageSize = min;

    out.showNetwork = bool('showNetwork');
    out.notifications = bool('notifications');

    let tpl = typeof src.filenameTemplate === 'string' ? src.filenameTemplate.trim() : '';
    if (!tpl) tpl = DEFAULTS.filenameTemplate;
    if (tpl.length > 100) tpl = tpl.slice(0, 100).trim() || DEFAULTS.filenameTemplate;
    out.filenameTemplate = tpl;

    return out;
  }
  MG.normalizeSettings = normalizeSettings;

  // ── Ошибки (русские тексты для UI) ───────────────────────────────────────

  const ERRORS = Object.freeze({
    drm: 'Поток защищён DRM или шифрованием, которое расширение не поддерживает (SAMPLE-AES и т. п.).',
    encrypted: 'Не удалось расшифровать сегменты потока: ключ недоступен или данные повреждены.',
    blobMse: 'Это поток MediaSource (MSE) — сохранить его как файл нельзя. Обычные blob-ссылки скачиваются, а MSE-потоки нет.',
    net: 'Не удалось получить данные. Проверьте подключение и попробуйте ещё раз.',
    http403: 'Сервер запретил доступ (403). Возможно, файл доступен только после входа на сайт.',
    http404: 'Файл не найден (404). Возможно, ссылка устарела.',
    playlist: 'Не удалось разобрать плейлист: это не m3u8 или в нём нет вариантов.',
    noSegments: 'В плейлисте нет сегментов — скачивать нечего.',
    memory: 'Поток слишком большой для склейки в памяти. Выберите качество пониже.',
    timeout: 'Сервер не ответил вовремя. Попробуйте ещё раз.',
    unknown: 'Не удалось выполнить загрузку.',
    multiInit: 'В потоке несколько init-сегментов (fMP4 со сменой инициализации) — такой поток расширение собрать не может.',
    interrupted: 'Загрузка прервалась: фоновая страница расширения была выгружена. Попробуйте скачать ещё раз.',
    badUrl: 'Скачивать можно только ссылки http(s).',
    // псевдонимы на случай других имён в UI-коде
    network: 'Не удалось получить данные. Проверьте подключение и попробуйте ещё раз.',
    blob: 'Это поток MediaSource (MSE) — сохранить его как файл нельзя. Обычные blob-ссылки скачиваются, а MSE-потоки нет.',
    sizeLimit: 'Поток слишком большой для склейки в памяти. Выберите качество пониже.',
    emptyPlaylist: 'Не удалось разобрать плейлист: это не m3u8 или в нём нет вариантов.'
  });
  MG.ERRORS = ERRORS;

  // ── Классификация URL ────────────────────────────────────────────────────

  function pathExt(url) {
    if (typeof url !== 'string') return '';
    let p = url.trim();
    const cut = p.search(/[?#]/);
    if (cut >= 0) p = p.slice(0, cut);
    const last = p.slice(p.lastIndexOf('/') + 1);
    const dot = last.lastIndexOf('.');
    if (dot <= 0) return '';
    return last.slice(dot + 1).toLowerCase();
  }
  MG.pathExt = pathExt;

  /** → { kind, ext } или null. Сегменты (ts/m4s), субтитры (vtt/srt) и blob:/data: отсекаются. */
  function classifyUrl(url) {
    if (typeof url !== 'string') return null;
    const s = url.trim();
    if (!s) return null;
    if (/^(blob|data|javascript|about|moz-extension|vbscript|chrome|resource|file):/i.test(s)) return null;
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s);
    if (scheme && !/^https?$/i.test(scheme[1])) return null;
    const ext = pathExt(s);
    if (!ext) return null;
    const kind = EXT_KIND[ext];
    if (!kind) return null;
    return { kind: kind, ext: ext };
  }
  MG.classifyUrl = classifyUrl;

  /** MIME → вид медиа. SVG и DASH отдают null. */
  function mimeToKind(mime) {
    if (typeof mime !== 'string') return null;
    const m = mime.split(';')[0].trim().toLowerCase();
    if (!m) return null;
    if (m === 'application/vnd.apple.mpegurl' || m === 'application/x-mpegurl' ||
        m === 'audio/mpegurl' || m === 'audio/x-mpegurl') return 'hls';
    if (m === 'application/dash+xml') return null;
    if (m === 'image/svg+xml') return null;
    if (m.indexOf('video/') === 0) return 'video';
    if (m.indexOf('audio/') === 0) return 'audio';
    if (m.indexOf('image/') === 0) return 'image';
    return null;
  }
  MG.mimeToKind = mimeToKind;

  // ── Заголовки ответа (webRequest.onHeadersReceived) ──────────────────────

  /** Массив заголовков Firefox [{name, value}] → объект с именами в нижнем регистре (первое значение важнее). */
  function headersToMap(responseHeaders) {
    const out = {};
    if (!Array.isArray(responseHeaders)) return out;
    for (const h of responseHeaders) {
      if (!h || !h.name) continue;
      const key = String(h.name).trim().toLowerCase();
      if (!key) continue;
      if (out[key] === undefined) out[key] = h.value === undefined || h.value === null ? '' : String(h.value);
    }
    return out;
  }
  MG.headersToMap = headersToMap;

  /** text/html, json, js, css, шрифты — это точно не медиа (кандидата убираем). */
  function isIgnorableContentType(ct) {
    if (typeof ct !== 'string') return false;
    const m = ct.split(';')[0].trim().toLowerCase();
    if (!m) return false;
    if (m === 'text/html' || m === 'application/xhtml+xml' || m === 'application/json' ||
        m === 'text/javascript' || m === 'application/javascript' || m === 'application/x-javascript' ||
        m === 'text/css') return true;
    if (m.indexOf('font/') === 0 || m.indexOf('application/font') === 0 || m.indexOf('application/x-font') === 0) return true;
    return false;
  }
  MG.isIgnorableContentType = isIgnorableContentType;

  /** Имя файла из content-disposition (filename* и filename), только базовое имя. */
  function filenameFromDisposition(cd) {
    if (typeof cd !== 'string' || !cd) return '';
    const base = (p) => {
      const parts = String(p || '').split(/[\\/]/);
      return parts[parts.length - 1] || '';
    };
    let m = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(cd);
    if (m) {
      let v = m[2].trim().replace(/^"|"$/g, '');
      try { v = decodeURIComponent(v); } catch (e) { /* оставляем как есть */ }
      if (v) return base(v);
    }
    m = /filename\s*=\s*"([^"]*)"/i.exec(cd) || /filename\s*=\s*([^;]+)/i.exec(cd);
    if (m) {
      const v = m[1].trim();
      if (v) return base(v);
    }
    return '';
  }
  MG.filenameFromDisposition = filenameFromDisposition;

  /**
   * Разбор заголовков ответа для сетевого кандидата.
   * → { action: 'ignore' }                       — content-type из игнор-списка (кандидата удалить)
   *   { action: 'skip' }                         — это не медиа
   *   { action: 'candidate', candidate: {...} }  — кандидат: url, kind, mime, mimeKind, sizeBytes, name, quality, pending
   * `pending: true` — URL без медиа-расширения, вид подтверждён только content-type.
   */
  function candidateFromHeaders(url, responseHeaders) {
    if (typeof url !== 'string' || !url) return { action: 'skip' };
    const headers = headersToMap(responseHeaders);
    const ct = headers['content-type'] || '';
    const cd = headers['content-disposition'] || '';
    const mimeKind = mimeToKind(ct);
    const info = classifyUrl(url);

    if (isIgnorableContentType(ct)) return { action: 'ignore' };
    if (!info && !mimeKind) return { action: 'skip' };

    const rawSize = headers['content-length'];
    const sizeNum = rawSize === undefined || rawSize === '' ? NaN : Number(rawSize);
    const sizeBytes = Number.isFinite(sizeNum) && sizeNum >= 0 ? sizeNum : null;

    return {
      action: 'candidate',
      candidate: {
        url: normalizeUrl(url),
        kind: mimeKind || info.kind,
        mime: ct ? ct.split(';')[0].trim().toLowerCase() : '',
        mimeKind: mimeKind || '',
        sizeBytes: sizeBytes,
        name: cd ? filenameFromDisposition(cd) : '',
        quality: guessQualityFromUrl(url) || '',
        pending: !info
      }
    };
  }
  MG.candidateFromHeaders = candidateFromHeaders;

  // ── Качество ─────────────────────────────────────────────────────────────

  /** Ближайшая стандартная высота (при равенстве — меньшая). */
  function labelFromHeight(h) {
    if (!Number.isFinite(h) || h < 144 || h > 4320) return null;
    let best = QUALITY_STEPS[0];
    let bestDiff = Infinity;
    for (const step of QUALITY_STEPS) {
      const diff = Math.abs(step - h);
      if (diff < bestDiff || (diff === bestDiff && step < best)) {
        bestDiff = diff;
        best = step;
      }
    }
    return best + 'p';
  }
  MG.labelFromHeight = labelFromHeight;

  /** Качество из текста (заголовок, label): '1080p' | '720p' | ... | null. */
  function guessQuality(text) {
    if (typeof text !== 'string' || !text) return null;
    const s = text.toLowerCase();
    // Порядок важен: сначала более высокие качества (fullhd раньше hd, 4k раньше 2k).
    const tokens = [
      ['2160p', ['2160p', '4k', 'uhd']],
      ['1440p', ['1440p', '2k']],
      ['1080p', ['1080p', 'fhd', 'fullhd', 'full hd']],
      ['720p', ['720p', 'hd']],
      ['480p', ['480p']],
      ['360p', ['360p']],
      ['240p', ['240p']]
    ];
    for (const pair of tokens) {
      const label = pair[0];
      for (const tok of pair[1]) {
        if (/[a-z]/.test(tok) && !/\d/.test(tok)) {
          // «hd», «4k», «fhd» ищем только как отдельное слово, чтобы не ловить «HDMI», «width»
          const re = new RegExp('(^|[^a-z0-9])' + tok.replace(/ /g, '\\s+') + '([^a-z0-9]|$)');
          if (re.test(s)) return label;
        } else if (s.indexOf(tok) >= 0) {
          return label;
        }
      }
    }
    // «1080p», «720p60» и т. п.
    const m = /(?<![0-9])(\d{3,4})\s*p/.exec(s);
    if (m) {
      const h = Number(m[1]);
      if (h >= 144 && h <= 4320) return labelFromHeight(h);
    }
    return null;
  }
  MG.guessQuality = guessQuality;

  /** Качество из URL: те же токены + стандартные высоты в разделителях (_720., /1080/, res=1080). */
  function guessQualityFromUrl(url) {
    if (typeof url !== 'string' || !url) return null;
    let s = url.trim();
    if (!s) return null;
    const hash = s.indexOf('#');
    if (hash >= 0) s = s.slice(0, hash);

    const byText = guessQuality(s);
    if (byText) return byText;

    // Берём максимальную стандартную высоту, стоящую отдельным числом между разделителями.
    const re = /(?:^|[^0-9])(240|360|480|720|1080|1440|2160)(?![0-9])/g;
    let best = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      const h = Number(m[1]);
      if (h > best) best = h;
      if (re.lastIndex === m.index) re.lastIndex++;
    }
    return best ? best + 'p' : null;
  }
  MG.guessQualityFromUrl = guessQualityFromUrl;

  /** '1080p' → 1080, 'best'/'поток' → null. */
  function qualityHeight(label) {
    if (typeof label === 'number') return Number.isFinite(label) && label > 0 ? Math.round(label) : null;
    if (typeof label !== 'string') return null;
    const s = label.trim();
    const exact = /^(\d{3,4})p?$/i.exec(s);
    if (exact) return Number(exact[1]) || null;
    const inText = /(\d{3,4})p/i.exec(s);
    if (inText) return Number(inText[1]) || null;
    return null;
  }
  MG.qualityHeight = qualityHeight;

  // ── srcset ───────────────────────────────────────────────────────────────

  /** Разбор srcset: [{ url, w, d }]. Запятые внутри URL не ломают разбор. */
  function parseSrcset(srcset) {
    const out = [];
    if (typeof srcset !== 'string') return out;
    const s = srcset;
    const n = s.length;
    let i = 0;
    const isWs = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
    while (i < n) {
      while (i < n && (isWs(s[i]) || s[i] === ',')) i++;
      if (i >= n) break;
      const urlStart = i;
      while (i < n && !isWs(s[i])) i++;
      let url = s.slice(urlStart, i);
      let desc = '';
      if (/,$/.test(url)) {
        url = url.replace(/,+$/, '');
      } else if (i < n) {
        const dStart = i;
        while (i < n && s[i] !== ',') i++;
        desc = s.slice(dStart, i);
        if (i < n) i++; // съедаем запятую-разделитель
      }
      if (!url) continue;
      let w = null;
      let d = null;
      const tokens = desc.trim() ? desc.trim().split(/\s+/) : [];
      for (const tok of tokens) {
        const m = /^(\d+(?:\.\d+)?)([wx])$/i.exec(tok);
        if (!m) continue;
        const val = parseFloat(m[1]);
        if (!Number.isFinite(val)) continue;
        if (m[2].toLowerCase() === 'w') {
          if (w === null) w = val;
        } else if (d === null) {
          d = val;
        }
      }
      out.push({ url: url, w: w, d: d });
    }
    return out;
  }
  MG.parseSrcset = parseSrcset;

  /** Лучший кандидат из srcset: максимум w, при равенстве — d, при равенстве — последний. */
  function pickSrcset(srcset) {
    const list = parseSrcset(srcset);
    if (!list.length) return null;
    let best = list[0];
    for (const c of list) {
      const bw = best.w === null ? 0 : best.w;
      const cw = c.w === null ? 0 : c.w;
      if (cw > bw) { best = c; continue; }
      if (cw < bw) continue;
      const bd = best.d === null ? 0 : best.d;
      const cd = c.d === null ? 0 : c.d;
      if (cd >= bd) best = c; // при равенстве берём последний
    }
    return best.url || null;
  }
  MG.pickSrcset = pickSrcset;

  // ── Имя файла ────────────────────────────────────────────────────────────

  /** Безопасное имя файла: без управляющих символов, <>:"/\|?*, зарезервированных имён Windows. */
  function sanitizeFilename(name, maxLen) {
    const limit = Number.isFinite(Number(maxLen)) && Number(maxLen) > 0 ? Math.floor(Number(maxLen)) : 150;
    if (name === null || name === undefined) return '';
    let s = String(name);
    // управляющие символы и запрещённые в Windows символы
    s = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[<>:"/\\|?*]/g, '');
    s = s.replace(/\s+/g, ' ').trim();
    if (s.length > limit) s = s.slice(0, limit);
    s = s.replace(/[. ]+$/, '').trim();
    if (!s) return '';
    const dot = s.indexOf('.');
    const stem = dot >= 0 ? s.slice(0, dot) : s;
    if (WINDOWS_RESERVED.test(stem.trim())) s = '_' + s;
    return s;
  }
  MG.sanitizeFilename = sanitizeFilename;

  /** 'ГГГГ-ММ-ДД' (локальное время). */
  function formatDate(d) {
    let date;
    if (d instanceof Date) date = d;
    else if (typeof d === 'number' || typeof d === 'string') date = new Date(d);
    else date = new Date();
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) date = new Date();
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }
  MG.formatDate = formatDate;

  /** Имя файла по шаблону: {name}_{quality}.{ext}; пустые токены и лишние разделители убираются. */
  function buildFilename(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    let template = typeof o.template === 'string' ? o.template.trim() : '';
    if (!template) template = DEFAULTS.filenameTemplate;

    const ext = typeof o.ext === 'string' ? o.ext.trim().replace(/^\.+/, '').toLowerCase().replace(/[^a-z0-9]/g, '') : '';
    let name = typeof o.name === 'string' ? o.name.trim() : '';
    // Если имя уже заканчивается тем же расширением — отрезаем, чтобы не было «video.mp4_1080p.mp4»
    if (name && ext && name.toLowerCase().endsWith('.' + ext)) name = name.slice(0, name.length - ext.length - 1);
    if (!name) name = 'media';

    const domain = typeof o.domain === 'string' ? o.domain.trim() : '';
    const quality = o.quality === null || o.quality === undefined ? '' : String(o.quality).trim();
    const dateStr = formatDate(o.date === undefined || o.date === null ? new Date() : o.date);

    // Если качество уже есть в имени (например, clip_360p), не дублируем его: clip_360p, а не clip_360p_360p
    let qualityToken = quality;
    if (qualityToken && name) {
      const q = qualityToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp('(^|[^a-z0-9])' + q + '($|[^a-z0-9])', 'i').test(name)) qualityToken = '';
    }

    let base = template
      .replace(/\{name\}/g, name)
      .replace(/\{domain\}/g, domain)
      .replace(/\{quality\}/g, qualityToken)
      .replace(/\{date\}/g, dateStr);

    // Чистим разделители: пустой {quality} не должен оставлять «_» или « - » на концах.
    base = base.replace(/\s+/g, ' ');
    base = base.replace(/\s*_\s*/g, '_');
    base = base.replace(/_{2,}/g, '_');
    base = base.replace(/\s*-\s*-\s*/g, ' - ');
    base = base.replace(/^[\s_-]+/, '').replace(/[\s_-]+$/, '');

    const maxBase = Math.max(1, 150 - (ext ? ext.length + 1 : 0));
    let clean = sanitizeFilename(base, maxBase);
    if (!clean) clean = 'file';

    if (ext && !clean.toLowerCase().endsWith('.' + ext)) clean = clean + '.' + ext;
    const result = sanitizeFilename(clean, 150);
    return result || ('file' + (ext ? '.' + ext : ''));
  }
  MG.buildFilename = buildFilename;

  // ── Размер, имена, расширения ────────────────────────────────────────────

  /** 870400 → "850 КБ", 44160000 → "42.1 МБ". */
  function humanSize(bytes) {
    if (bytes === null || bytes === undefined || bytes === '') return null;
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return null;
    const units = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
    let value = n;
    let idx = 0;
    while (value >= 1024 && idx < units.length - 1) {
      value = value / 1024;
      idx++;
    }
    if (idx === 0) return Math.round(value) + ' Б';
    let str = value.toFixed(1);
    if (str.endsWith('.0')) str = str.slice(0, -2);
    return str + ' ' + units[idx];
  }
  MG.humanSize = humanSize;

  /** Последний сегмент пути без расширения (декодированный) или null. */
  function guessNameFromUrl(url) {
    if (typeof url !== 'string') return null;
    let s = url.trim();
    if (!s) return null;
    const cut = s.search(/[?#]/);
    if (cut >= 0) s = s.slice(0, cut);
    try {
      const u = new URL(s);
      s = u.pathname;
    } catch (e) {
      // относительный путь или blob: — разбираем как есть
    }
    let last = s.slice(s.lastIndexOf('/') + 1);
    if (!last) return null;
    try { last = decodeURIComponent(last); } catch (e) { /* оставляем как есть */ }
    last = last.replace(/\.[a-z0-9]{1,8}$/i, '').trim();
    return last || null;
  }
  MG.guessNameFromUrl = guessNameFromUrl;

  /** MIME → расширение ('' если неизвестно). */
  function extensionFromMime(mime) {
    if (typeof mime !== 'string') return '';
    const m = mime.split(';')[0].trim().toLowerCase();
    return MIME_EXT[m] || '';
  }
  MG.extensionFromMime = extensionFromMime;

  // ── HLS: разбор m3u8 ─────────────────────────────────────────────────────

  function resolveUrl(u, base) {
    if (typeof u !== 'string' || !u.trim()) return '';
    const raw = u.trim();
    if (!base) {
      try { return new URL(raw).href; } catch (e) { return raw; }
    }
    try { return new URL(raw, base).href; } catch (e) { return raw; }
  }

  function parseAttrs(line) {
    const out = {};
    if (typeof line !== 'string') return out;
    const re = /([A-Za-z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      let v = (m[2] || '').trim();
      if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') v = v.slice(1, -1);
      out[m[1].toUpperCase()] = v;
    }
    return out;
  }

  /** IV по умолчанию для AES-128: 16 байт big-endian номера сегмента, hex-строка. */
  function sequenceIvHex(seq) {
    const n = Number(seq) || 0;
    let hex = Math.max(0, Math.floor(n)).toString(16);
    if (hex.length > 32) hex = hex.slice(-32);
    return hex.padStart(32, '0');
  }
  MG.sequenceIvHex = sequenceIvHex;

  function normalizeIvHex(iv) {
    if (typeof iv !== 'string') return null;
    let s = iv.trim().toLowerCase().replace(/^0x/, '');
    if (!/^[0-9a-f]+$/.test(s) || !s) return null;
    if (s.length > 32) s = s.slice(-32);
    return s.padStart(32, '0');
  }

  /** Разбор EXT-X-MEDIA / EXT-X-STREAM-INF / media-плейлиста. При мусоре — null. */
  function parseM3u8(text, baseUrl) {
    if (typeof text !== 'string') return null;
    let src = text.replace(/^\uFEFF/, '');
    if (!src.trim()) return null;

    const rawLines = src.split(/\r?\n/);
    const lines = rawLines.map((l) => l.trim()).filter((l) => l !== '');

    let hasStreamInf = false;
    let hasExtInf = false;
    let hasMediaSeqTag = false;
    for (const line of lines) {
      if (line.startsWith('#EXT-X-STREAM-INF')) hasStreamInf = true;
      else if (line.startsWith('#EXTINF')) hasExtInf = true;
      else if (line.startsWith('#EXT-X-TARGETDURATION') || line.startsWith('#EXT-X-MEDIA-SEQUENCE') || line.startsWith('#EXT-X-ENDLIST')) hasMediaSeqTag = true;
    }

    if (hasStreamInf) return parseMaster(lines, baseUrl);
    if (hasExtInf || hasMediaSeqTag) return parseMedia(lines, baseUrl);
    return null;
  }
  MG.parseM3u8 = parseM3u8;

  function parseMaster(lines, baseUrl) {
    const variants = [];
    const audio = [];
    let pending = null; // атрибуты последнего EXT-X-STREAM-INF

    for (const line of lines) {
      if (line.startsWith('#EXT-X-MEDIA:')) {
        const a = parseAttrs(line.slice('#EXT-X-MEDIA:'.length));
        if ((a.TYPE || '').toUpperCase() !== 'AUDIO') continue;
        if (!a.URI) continue; // дорожка без URI вшита в вариант — скачивать отдельно нечего
        audio.push({
          url: resolveUrl(a.URI, baseUrl),
          name: a.NAME || '',
          language: a.LANGUAGE || '',
          isDefault: (a.DEFAULT || '').toUpperCase() === 'YES',
          group: a['GROUP-ID'] || ''
        });
        continue;
      }
      if (line.startsWith('#EXT-X-STREAM-INF:')) {
        pending = parseAttrs(line.slice('#EXT-X-STREAM-INF:'.length));
        continue;
      }
      if (line.startsWith('#')) continue;
      if (pending) {
        const attrs = pending;
        pending = null;
        let width = 0;
        let height = 0;
        let resolution = '';
        if (attrs.RESOLUTION) {
          resolution = attrs.RESOLUTION;
          const rm = /^(\d{2,5})\s*[x×]\s*(\d{2,5})$/i.exec(resolution);
          if (rm) {
            width = Number(rm[1]) || 0;
            height = Number(rm[2]) || 0;
          }
        }
        const bandwidth = Number(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH'] || 0) || 0;
        const frameRate = attrs['FRAME-RATE'] ? Number(attrs['FRAME-RATE']) || null : null;
        variants.push({
          url: resolveUrl(line, baseUrl),
          bandwidth: bandwidth,
          width: width,
          height: height,
          resolution: resolution,
          name: height ? height + 'p' : (resolution || 'поток'),
          codecs: attrs.CODECS || '',
          audioGroup: attrs.AUDIO || '',
          frameRate: frameRate
        });
      }
    }

    // по высоте (убыв.), затем по битрейту (убыв.); поток без высоты — в конец
    variants.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));

    const hasAudioOnly = audio.length > 0 || variants.some((v) => !v.height);
    return { type: 'master', variants: variants, audio: audio, hasAudioOnly: hasAudioOnly };
  }

  function parseMedia(lines, baseUrl) {
    const segments = [];
    const keyUris = [];
    const mapUris = [];               // уникальные URI из EXT-X-MAP (для обнаружения смены init)
    let initUrl;
    let duration = 0;
    let targetDuration = null;
    let mediaSequence = 0;
    let encrypted = false;
    let encryptionMethod = null;
    let currentKey = null;            // { method, uri, iv }
    let pendingDuration = null;
    let pendingRange = null;
    const rangeEnds = new Map();      // url → конец предыдущего BYTERANGE для авто-смещения

    for (const line of lines) {
      if (line.startsWith('#EXT-X-TARGETDURATION:')) {
        const n = Number(line.slice('#EXT-X-TARGETDURATION:'.length).trim());
        if (Number.isFinite(n) && n > 0) targetDuration = n;
        continue;
      }
      if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
        const n = Number(line.slice('#EXT-X-MEDIA-SEQUENCE:'.length).trim());
        if (Number.isFinite(n) && n >= 0) mediaSequence = Math.floor(n);
        continue;
      }
      if (line.startsWith('#EXTINF:')) {
        const body = line.slice('#EXTINF:'.length);
        const n = parseFloat(body.split(',')[0]);
        pendingDuration = Number.isFinite(n) && n >= 0 ? n : 0;
        continue;
      }
      if (line.startsWith('#EXT-X-BYTERANGE:')) {
        const body = line.slice('#EXT-X-BYTERANGE:'.length).trim();
        const m = /^(\d+)(?:@(\d+))?$/.exec(body);
        if (m) {
          const length = Number(m[1]);
          const offset = m[2] !== undefined ? Number(m[2]) : null;
          if (length > 0) pendingRange = { length: length, offset: offset };
        }
        continue;
      }
      if (line.startsWith('#EXT-X-MAP:')) {
        const a = parseAttrs(line.slice('#EXT-X-MAP:'.length));
        if (a.URI) {
          const resolved = resolveUrl(a.URI, baseUrl);
          if (!initUrl) initUrl = resolved;
          if (mapUris.indexOf(resolved) === -1) mapUris.push(resolved);
        }
        continue;
      }
      if (line.startsWith('#EXT-X-KEY:')) {
        const a = parseAttrs(line.slice('#EXT-X-KEY:'.length));
        const method = (a.METHOD || '').toUpperCase();
        if (!method || method === 'NONE') {
          currentKey = null;
          continue;
        }
        const uri = a.URI ? resolveUrl(a.URI, baseUrl) : '';
        const iv = normalizeIvHex(a.IV);
        const keyFormat = (a.KEYFORMAT || '').toLowerCase();
        currentKey = { method: method, uri: uri, iv: iv, keyFormat: keyFormat };
        if (uri) keyUris.push(uri);
        if (method !== 'NONE') {
          encrypted = true;
          // «худший» метод важнее: SAMPLE-AES всегда означает отказ
          if (!encryptionMethod || encryptionMethod === 'AES-128') encryptionMethod = method;
        }
        continue;
      }
      if (line.startsWith('#')) continue;

      // строка без # — это URI сегмента
      const url = resolveUrl(line, baseUrl);
      const seq = mediaSequence + segments.length;
      const seg = { url: url, duration: pendingDuration === null ? 0 : pendingDuration, sequence: seq };
      if (pendingRange) {
        const len = pendingRange.length;
        let off = pendingRange.offset;
        if (off === null || off === undefined) off = rangeEnds.get(url) || 0;
        seg.range = { offset: off, length: len };
        rangeEnds.set(url, off + len);
      }
      if (currentKey && currentKey.method !== 'NONE') {
        seg.key = {
          method: currentKey.method,
          uri: currentKey.uri,
          // IV по умолчанию — номер сегмента (big-endian, 16 байт)
          iv: currentKey.iv || normalizeIvHex(sequenceIvHex(seq))
        };
      } else {
        seg.key = null;
      }
      segments.push(seg);
      duration += seg.duration;
      pendingDuration = null;
      pendingRange = null;
    }

    const result = {
      type: 'media',
      segments: segments,
      duration: Math.round(duration * 1000) / 1000,
      encrypted: encrypted,
      encryptionMethod: encryptionMethod,
      targetDuration: targetDuration,
      mediaSequence: mediaSequence,
      keyUris: keyUris,
      // несколько разных EXT-X-MAP в одном плейлисте: склейка «как есть» даст битый файл
      mapSwitches: mapUris.length > 1
    };
    if (initUrl) result.initUrl = initUrl;
    return result;
  }

  /** Выбор варианта из master-плейлиста. → { type:'video'|'audio', url, name, ... } или null. */
  function pickHlsVariant(meta, opts) {
    if (!meta || meta.type !== 'master') return null;
    const o = opts && typeof opts === 'object' ? opts : {};
    const variants = (Array.isArray(meta.variants) ? meta.variants : []).filter((v) => v && v.url);
    const audio = (Array.isArray(meta.audio) ? meta.audio : []).filter((a) => a && a.url);

    const asVariant = (v, type) => ({
      type: type,
      url: v.url,
      name: v.name || (v.height ? v.height + 'p' : 'поток'),
      height: v.height || null,
      width: v.width || null,
      bandwidth: v.bandwidth || null,
      codecs: v.codecs || '',
      frameRate: v.frameRate || null,
      audioGroup: v.audioGroup || ''
    });
    const audioTrack = (a) => ({
      type: 'audio',
      url: a.url,
      name: a.name || a.language || 'аудио',
      language: a.language || '',
      group: a.group || ''
    });

    // audioOnly имеет смысл, только если в master реально есть аудиодорожки (EXT-X-MEDIA:TYPE=AUDIO).
    // Если их нет — возвращаем обычный видео-вариант (type:'video'), чтобы не «качать видео под видом аудио».
    if (o.audioOnly && audio.length) {
      const pick = audio.find((a) => a.isDefault) || audio[0];
      return audioTrack(pick);
    }

    if (!variants.length) return null;

    const known = variants.filter((v) => v.height > 0)
      .sort((a, b) => (b.height - a.height) || ((b.bandwidth || 0) - (a.bandwidth || 0)) || ((b.width || 0) - (a.width || 0)));
    const unknown = variants.filter((v) => !(v.height > 0));

    const quality = o.quality;
    const Q = (quality === undefined || quality === null || quality === '' || quality === 'best') ? null : qualityHeight(quality);

    if (!Q) return asVariant(known[0] || unknown[0], 'video');

    const le = known.filter((v) => v.height <= Q); // уже отсортировано по убыванию высоты
    if (le.length) return asVariant(le[0], 'video');

    const gt = known.filter((v) => v.height > Q)
      .sort((a, b) => (a.height - b.height) || ((b.bandwidth || 0) - (a.bandwidth || 0)));
    if (gt.length) return asVariant(gt[0], 'video');

    return asVariant(unknown[0], 'video');
  }
  MG.pickHlsVariant = pickHlsVariant;

  // ── Автовыбор лучшего ────────────────────────────────────────────────────

  function itemHeight(it) {
    if (!it) return 0;
    const h = Number(it.height);
    if (Number.isFinite(h) && h > 0) return h;
    return qualityHeight(it.quality) || 0;
  }
  function itemWidth(it) {
    const w = Number(it && it.width);
    return Number.isFinite(w) && w > 0 ? w : 0;
  }
  function itemBitrate(it) {
    const b = Number(it && (it.bitrate || it.bandwidth));
    return Number.isFinite(b) && b > 0 ? b : 0;
  }
  function itemSize(it) {
    const s = Number(it && it.sizeBytes);
    return Number.isFinite(s) && s > 0 ? s : 0;
  }
  function domRank(it) {
    return it && (it.source === 'dom' || it.fromElement === true) ? 1 : 0;
  }
  function kindOf(it) {
    if (!it) return null;
    if (typeof it.kind === 'string' && it.kind) return it.kind;
    const c = classifyUrl(it.url);
    return c ? c.kind : null;
  }
  function itemExt(it) {
    if (!it) return '';
    const c = classifyUrl(it.url);
    if (c) return c.ext;
    if (it.mime) {
      const e = extensionFromMime(it.mime);
      if (e) return e;
    }
    if (typeof it.ext === 'string') return it.ext.toLowerCase();
    return '';
  }

  function cmpVideoDesc(a, b) {
    return (itemHeight(a) - itemHeight(b)) ||
      (itemBitrate(a) - itemBitrate(b)) ||
      (itemSize(a) - itemSize(b)) ||
      (domRank(a) - domRank(b));
  }

  function pickByQuality(list, quality) {
    const items = list.slice();
    const withH = items.filter((it) => itemHeight(it) > 0);
    const without = items.filter((it) => !(itemHeight(it) > 0)).sort((a, b) => cmpVideoDesc(b, a));
    const Q = (quality === undefined || quality === null || quality === '' || quality === 'best') ? null : qualityHeight(quality);
    if (!Q) {
      const all = items.slice().sort((a, b) => cmpVideoDesc(b, a));
      return all[0] || null;
    }
    const le = withH.filter((it) => itemHeight(it) <= Q).sort((a, b) => cmpVideoDesc(b, a));
    if (le.length) return le[0];
    const gt = withH.filter((it) => itemHeight(it) > Q).sort((a, b) => {
      return (itemHeight(a) - itemHeight(b)) || (itemBitrate(b) - itemBitrate(a)) ||
        (itemSize(b) - itemSize(a)) || (domRank(b) - domRank(a));
    });
    if (gt.length) return gt[0];
    return without[0] || null;
  }

  function pickBestAudio(list, preferredFormat) {
    const want = typeof preferredFormat === 'string' && preferredFormat ? preferredFormat.toLowerCase() : 'any';
    const rank = (it) => (want !== 'any' && itemExt(it) === want ? 1 : 0);
    const sorted = list.slice().sort((a, b) => {
      return (rank(b) - rank(a)) ||
        (itemBitrate(b) - itemBitrate(a)) ||
        (itemSize(b) - itemSize(a)) ||
        (domRank(b) - domRank(a));
    });
    return sorted[0] || null;
  }

  function pickBestStream(list) {
    const sorted = list.slice().sort((a, b) => {
      return (itemHeight(b) - itemHeight(a)) ||
        (itemBitrate(b) - itemBitrate(a)) ||
        (itemSize(b) - itemSize(a)) ||
        (domRank(b) - domRank(a));
    });
    return sorted[0] || null;
  }

  function pickBestImage(list) {
    const area = (it) => itemWidth(it) * itemHeight(it);
    const sorted = list.slice().sort((a, b) => {
      return (area(b) - area(a)) ||
        (itemSize(b) - itemSize(a)) ||
        (domRank(b) - domRank(a));
    });
    return sorted[0] || null;
  }

  function audioWhy(it) {
    const ext = itemExt(it);
    return 'аудио' + (ext ? ' · ' + ext : '');
  }
  function videoWhy(it) {
    const h = itemHeight(it);
    const label = (typeof it.quality === 'string' && it.quality) || (h ? h + 'p' : '');
    const ext = itemExt(it);
    const parts = [label, ext].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'видео';
  }
  function hlsWhy(it) {
    const h = itemHeight(it);
    const label = (typeof it.quality === 'string' && it.quality) || (h ? h + 'p' : '');
    return 'поток' + (label ? ' · ' + label : '');
  }
  function imageWhy(it) {
    const w = itemWidth(it);
    const h = itemHeight(it);
    return 'картинка' + (w && h ? ' · ' + w + '×' + h : '');
  }

  /** Автовыбор лучшего элемента. → { item, why } или null. */
  function autoPick(items, settings) {
    const s = normalizeSettings(settings);
    const list = (Array.isArray(items) ? items : []).filter((it) => it && typeof it.url === 'string' && it.url);
    const allowed = list.filter((it) => {
      const k = kindOf(it);
      if (!k) return false;
      if (k === 'image') return s.showImages;
      return k === 'video' || k === 'audio' || k === 'hls';
    });
    if (!allowed.length) return null;

    const audios = allowed.filter((it) => kindOf(it) === 'audio');
    const videos = allowed.filter((it) => kindOf(it) === 'video');
    const streams = allowed.filter((it) => kindOf(it) === 'hls');
    const images = allowed.filter((it) => kindOf(it) === 'image');

    if (s.musicFirst && audios.length) {
      const best = pickBestAudio(audios, s.preferredAudioFormat);
      if (best) return { item: best, why: audioWhy(best) };
    }
    if (videos.length) {
      const best = pickByQuality(videos, s.preferredQuality);
      if (best) return { item: best, why: videoWhy(best) };
    }
    if (streams.length) {
      const best = pickBestStream(streams);
      if (best) return { item: best, why: hlsWhy(best) };
    }
    if (audios.length) {
      const best = pickBestAudio(audios, s.preferredAudioFormat);
      if (best) return { item: best, why: audioWhy(best) };
    }
    if (images.length) {
      const best = pickBestImage(images);
      if (best) return { item: best, why: imageWhy(best) };
    }
    return null;
  }
  MG.autoPick = autoPick;

  // ── Слияние DOM и сети ───────────────────────────────────────────────────

  /** Проходит ли картинка фильтр minImageSize (gif с стороной ≥ 64 не режем). */
  function passesImageSize(w, h, min, isGif) {
    const ww = Number(w) > 0 ? Number(w) : 0;
    const hh = Number(h) > 0 ? Number(h) : 0;
    if (!ww && !hh) return true; // размеры неизвестны — не отсекаем
    if (ww && hh) {
      if (ww >= min || hh >= min) return true;
      return !!isGif && Math.max(ww, hh) >= 64;
    }
    const side = ww || hh;
    if (side >= min) return true;
    return !!isGif && side >= 64;
  }
  MG.passesImageSize = passesImageSize;

  function makeId(url) {
    return 'mg-' + hash(url).toString(16).padStart(8, '0');
  }
  MG.makeId = makeId;

  const MERGE_FILL_FIELDS = ['poster', 'height', 'width', 'mime', 'name', 'quality', 'sizeBytes', 'bitrate', 'frameUrl', 'isBlob', 'posterOf'];
  const MERGE_NET_FIELDS = ['mime', 'sizeBytes', 'name', 'bitrate', 'quality', 'poster', 'height', 'width'];

  /** Дедуп по нормализованному URL, фильтры showImages/showNetwork/minImageSize, сортировка. */
  function mergeItems(domItems, netItems, settings) {
    const s = normalizeSettings(settings);
    const result = new Map();
    const domList = Array.isArray(domItems) ? domItems : [];
    const netList = Array.isArray(netItems) ? netItems : [];

    const accept = (it) => {
      if (!it || typeof it.url !== 'string') return null;
      const url = normalizeUrl(it.url);
      if (!url) return null;
      if (/^data:/i.test(url)) return null;
      if (/^blob:/i.test(url) && !it.isBlob) return null;
      const kind = it.kind || (classifyUrl(url) || {}).kind || null;
      if (!kind) return null;
      if (kind === 'image') {
        if (!s.showImages) return null;
        const ext = pathExt(url);
        const isGif = ext === 'gif';
        if (!passesImageSize(it.width, it.height, s.minImageSize, isGif)) return null;
      }
      const copy = Object.assign({}, it);
      copy.url = url;
      copy.kind = kind;
      delete copy.pending;
      return copy;
    };

    for (const it of domList) {
      const copy = accept(it);
      if (!copy) continue;
      copy.source = copy.source || 'dom';
      if (copy.fromElement === undefined) copy.fromElement = true;
      const prev = result.get(copy.url);
      if (prev) {
        for (const f of MERGE_FILL_FIELDS) {
          if ((prev[f] === undefined || prev[f] === null || prev[f] === '') && copy[f] !== undefined && copy[f] !== null && copy[f] !== '') {
            prev[f] = copy[f];
          }
        }
        continue;
      }
      if (!copy.id) copy.id = makeId(copy.url);
      result.set(copy.url, copy);
    }

    if (s.showNetwork) {
      for (const it of netList) {
        const copy = accept(it);
        if (!copy) continue;
        const prev = result.get(copy.url);
        if (prev) {
          // DOM-версия приоритетнее: из сети только добираем mime/размер/имя
          for (const f of MERGE_NET_FIELDS) {
            if ((prev[f] === undefined || prev[f] === null || prev[f] === '') && copy[f] !== undefined && copy[f] !== null && copy[f] !== '') {
              prev[f] = copy[f];
            }
          }
          continue;
        }
        copy.source = 'network';
        if (copy.fromElement === undefined) copy.fromElement = false;
        if (!copy.id) copy.id = makeId(copy.url);
        result.set(copy.url, copy);
      }
    }

    const KIND_ORDER = { video: 0, hls: 1, audio: 2, image: 3 };
    const area = (it) => itemWidth(it) * itemHeight(it);
    const arr = Array.from(result.values());
    arr.sort((a, b) => {
      const kd = (KIND_ORDER[a.kind] === undefined ? 9 : KIND_ORDER[a.kind]) - (KIND_ORDER[b.kind] === undefined ? 9 : KIND_ORDER[b.kind]);
      if (kd) return kd;
      let d = 0;
      if (a.kind === 'image') {
        d = (area(b) - area(a)) || (itemSize(b) - itemSize(a)) || (domRank(b) - domRank(a));
      } else if (a.kind === 'audio') {
        d = (itemBitrate(b) - itemBitrate(a)) || (itemSize(b) - itemSize(a)) || (domRank(b) - domRank(a));
      } else {
        d = (itemHeight(b) - itemHeight(a)) || (itemBitrate(b) - itemBitrate(a)) || (itemSize(b) - itemSize(a)) || (domRank(b) - domRank(a));
      }
      if (d) return d;
      return a.url < b.url ? -1 : (a.url > b.url ? 1 : 0);
    });
    return arr;
  }
  MG.mergeItems = mergeItems;

  // ── Прочее ───────────────────────────────────────────────────────────────

  /** FNV-1a 32 бита (детерминированный). */
  function hash(str) {
    const s = str === null || str === undefined ? '' : String(str);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }
  MG.hash = hash;

  /** Короткий случайный идентификатор задачи/запроса. */
  function uid() {
    const t = Date.now().toString(36);
    const r = Math.random().toString(36).slice(2, 10);
    const r2 = Math.random().toString(36).slice(2, 6);
    return t + r + r2;
  }
  MG.uid = uid;

  /** URL без hash, приведённый к строке (query сохраняется — нужен для дедупликации). */
  function normalizeUrl(url) {
    if (url === null || url === undefined) return '';
    let s = String(url).trim();
    if (!s) return '';
    const i = s.indexOf('#');
    if (i >= 0) s = s.slice(0, i);
    return s;
  }
  MG.normalizeUrl = normalizeUrl;

  /** Hex-строка (IV) → Uint8Array(16). */
  function hexToBytes(hex) {
    if (typeof hex !== 'string') return null;
    let s = hex.trim().toLowerCase().replace(/^0x/, '');
    if (!s || !/^[0-9a-f]+$/.test(s)) return null;
    if (s.length % 2) s = '0' + s;
    const out = new Uint8Array(s.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
    return out;
  }
  MG.hexToBytes = hexToBytes;

  /**
   * Расширение сегмента по его первым байтам (когда в URL расширения нет):
   *  0x47 — синхробайт MPEG-TS; сигнатура «ftyp»/«styp» в байтах 4–7 — ISO BMFF (mp4/fMP4).
   * → 'ts' | 'mp4' | ''
   */
  function sniffSegmentExt(bytes) {
    if (!bytes) return '';
    let u8 = null;
    if (bytes instanceof Uint8Array) u8 = bytes;
    else if (typeof ArrayBuffer !== 'undefined' && bytes instanceof ArrayBuffer) u8 = new Uint8Array(bytes);
    else if (bytes && bytes.buffer instanceof ArrayBuffer) u8 = new Uint8Array(bytes.buffer, bytes.byteOffset || 0, bytes.byteLength || 0);
    if (!u8 || !u8.length) return '';
    if (u8[0] === 0x47) return 'ts';
    if (u8.length >= 8) {
      const fourcc = String.fromCharCode(u8[4], u8[5], u8[6], u8[7]);
      if (fourcc === 'ftyp' || fourcc === 'styp') return 'mp4';
    }
    return '';
  }
  MG.sniffSegmentExt = sniffSegmentExt;

  /**
   * Расширение файла, который получится после склейки HLS-сегментов.
   * opts.sniff — подсказка по первым байтам ('ts' | 'mp4') для случая, когда по URL
   * расширение не определить (сегменты без расширения и без EXT-X-MAP).
   */
  function hlsOutputExt(meta, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const audioOnly = !!o.audioOnly;
    const segs = meta && Array.isArray(meta.segments) ? meta.segments : [];
    if (meta && meta.initUrl) return audioOnly ? 'm4a' : 'mp4';
    if (!segs.length) return audioOnly ? 'm4a' : 'mp4';
    const exts = segs.map((sg) => pathExt((sg && sg.url) || ''));
    const allAre = (e) => exts.length > 0 && exts.every((x) => x === e);
    if (allAre('aac')) return 'aac';
    if (allAre('ts') || exts.some((x) => x === 'ts')) return 'ts';
    if (sniffSegmentExtHint(o.sniff) === 'ts') return 'ts';
    return audioOnly ? 'm4a' : 'mp4';
  }
  MG.hlsOutputExt = hlsOutputExt;

  function sniffSegmentExtHint(v) {
    return v === 'ts' || v === 'mp4' ? v : '';
  }

  /**
   * Расшифровка сегмента HLS AES-128-CBC.
   * Важно: WebCrypto всегда снимает PKCS#7-паддинг, а медиа-сегменты HLS
   * зашифрованы без него. Поэтому в конец дописываем фиктивный блок, который
   * гарантированно расшифруется в 0x10 × 16 байт: WebCrypto снимет ровно его
   * и вернёт исходные данные без изменений (подходит для любых данных, кратных 16 байтам).
   */
  async function decryptAes128Cbc(cryptoKey, iv, data) {
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) throw new Error('WebCrypto недоступен');
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const ivBytes = iv instanceof Uint8Array ? iv : new Uint8Array(iv);
    if (ivBytes.length !== 16) throw new Error('Некорректный IV');
    if (bytes.length === 0) return new Uint8Array(0);
    if (bytes.length % 16 !== 0) throw new Error('encrypted');

    const tail = bytes.subarray(bytes.length - 16);
    const target = new Uint8Array(16); // D(fake) должен быть равен target
    for (let i = 0; i < 16; i++) target[i] = tail[i] ^ 0x10;

    // E(target) получаем через encrypt с нулевым IV: первый блок шифртекста = E(target)
    const zeroIv = new Uint8Array(16);
    const enc = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: zeroIv }, cryptoKey, target));
    const fake = enc.subarray(0, 16);

    const buf = new Uint8Array(bytes.length + 16);
    buf.set(bytes, 0);
    buf.set(fake, bytes.length);
    const plain = await subtle.decrypt({ name: 'AES-CBC', iv: ivBytes }, cryptoKey, buf);
    return new Uint8Array(plain);
  }
  MG.decryptAes128Cbc = decryptAes128Cbc;

  /** Импорт AES-128 ключа для decryptAes128Cbc (нужны и encrypt, и decrypt). */
  async function importAesKey(rawKey) {
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) throw new Error('WebCrypto недоступен');
    const bytes = rawKey instanceof Uint8Array ? rawKey : new Uint8Array(rawKey);
    if (bytes.length !== 16) throw new Error('Некорректный ключ AES-128');
    return subtle.importKey('raw', bytes, { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']);
  }
  MG.importAesKey = importAesKey;

  // ── Экспорт ──────────────────────────────────────────────────────────────

  globalThis.MG = MG;

  if (typeof module !== 'undefined' && module.exports) module.exports = MG;
})();
