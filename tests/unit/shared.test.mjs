import test from 'node:test';
import assert from 'node:assert/strict';
import { MG } from './_load.mjs';

// ── classifyUrl / mimeToKind ────────────────────────────────────────────────

const EXT_CASES = {
  video: ['mp4', 'webm', 'mov', 'm4v', 'ogv', 'mkv', 'avi', 'flv', '3gp'],
  audio: ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba'],
  image: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp'],
  hls: ['m3u8']
};

for (const [kind, exts] of Object.entries(EXT_CASES)) {
  test(`classifyUrl: расширения ${kind}`, () => {
    for (const ext of exts) {
      assert.deepEqual(MG.classifyUrl(`https://cdn.example.test/files/clip.${ext}`), { kind, ext }, ext);
      // query и hash не мешают, регистр не важен
      assert.deepEqual(
        MG.classifyUrl(`https://cdn.example.test/files/CLIP.${ext.toUpperCase()}?token=abc&x=1#t=10`),
        { kind, ext },
        ext + ' (query/hash/регистр)'
      );
      // относительный путь тоже подходит
      assert.deepEqual(MG.classifyUrl(`media/video.${ext}`), { kind, ext }, ext + ' (относительный)');
    }
  });
}

test('classifyUrl: null для blob/data/js/about/moz-extension/пустого', () => {
  const bad = [
    'blob:https://example.test/11111111-2222-3333-4444-555555555555',
    'data:image/png;base64,AAAA',
    'data:video/mp4;base64,AAAA',
    'javascript:void(0)',
    'about:blank',
    'moz-extension://1234/video.mp4',
    '',
    '   ',
    null,
    undefined,
    42,
    {}
  ];
  for (const u of bad) assert.equal(MG.classifyUrl(u), null, String(u));
});

test('classifyUrl: null для сегментов, субтитров, svg и адресов без расширения', () => {
  const bad = [
    'https://cdn.example.test/stream/seg-0001.ts',
    'https://cdn.example.test/stream/seg-0002.m4s',
    'https://cdn.example.test/subs/ru.vtt',
    'https://cdn.example.test/subs/ru.srt',
    'https://cdn.example.test/img/logo.svg',
    'https://cdn.example.test/get?id=1&file=a.mp4',
    'https://cdn.example.test/watch',
    'https://cdn.example.test/'
  ];
  for (const u of bad) assert.equal(MG.classifyUrl(u), null, u);
});

test('classifyUrl: адрес с расширением в пути, но без него в имени файла', () => {
  assert.deepEqual(MG.classifyUrl('https://cdn.example.test/mp4/'), null);
  assert.deepEqual(MG.classifyUrl('https://cdn.example.test/video.mp4/'), null);
});

test('mimeToKind', () => {
  assert.equal(MG.mimeToKind('video/mp4'), 'video');
  assert.equal(MG.mimeToKind('video/webm; codecs=vp9'), 'video');
  assert.equal(MG.mimeToKind('audio/mpeg'), 'audio');
  assert.equal(MG.mimeToKind('audio/mp4'), 'audio');
  assert.equal(MG.mimeToKind('audio/ogg; codecs=opus'), 'audio');
  assert.equal(MG.mimeToKind('image/jpeg'), 'image');
  assert.equal(MG.mimeToKind('IMAGE/WEBP'), 'image');
  assert.equal(MG.mimeToKind('application/vnd.apple.mpegurl'), 'hls');
  assert.equal(MG.mimeToKind('application/x-mpegURL; charset=utf-8'), 'hls');
  assert.equal(MG.mimeToKind('image/svg+xml'), null);
  assert.equal(MG.mimeToKind('application/dash+xml'), null);
  assert.equal(MG.mimeToKind('text/html'), null);
  assert.equal(MG.mimeToKind('application/json'), null);
  assert.equal(MG.mimeToKind(''), null);
  assert.equal(MG.mimeToKind(null), null);
  assert.equal(MG.mimeToKind(undefined), null);
});

// ── Заголовки ответа и сетевые кандидаты ───────────────────────────────────

test('headersToMap: имена в нижнем регистре, первое значение важнее, мусор игнорируется', () => {
  const map = MG.headersToMap([
    { name: 'Content-Type', value: 'video/mp4' },
    { name: 'content-length', value: '33062' },
    { name: 'Content-Disposition', value: 'attachment; filename="clip.mp4"' },
    { name: 'content-type', value: 'text/plain' },
    null,
    {},
    { name: '', value: 'x' },
    { name: 'X-Empty', value: null }
  ]);
  assert.equal(map['content-type'], 'video/mp4');
  assert.equal(map['content-length'], '33062');
  assert.equal(map['content-disposition'], 'attachment; filename="clip.mp4"');
  assert.equal(map['x-empty'], '');
  assert.equal('' in map, false);
  assert.deepEqual(MG.headersToMap(undefined), {});
  assert.deepEqual(MG.headersToMap('not-an-array'), {});
});

test('filenameFromDisposition: обычное имя, filename*, только базовое имя', () => {
  assert.equal(MG.filenameFromDisposition('attachment; filename="clip.mp4"'), 'clip.mp4');
  assert.equal(MG.filenameFromDisposition('attachment; filename=track.mp3'), 'track.mp3');
  assert.equal(MG.filenameFromDisposition('attachment; filename="Отчёт 2026.mp4"'), 'Отчёт 2026.mp4');
  assert.equal(MG.filenameFromDisposition("attachment; filename*=UTF-8''%D1%84%D0%B0%D0%B9%D0%BB.mp3"), 'файл.mp3');
  assert.equal(MG.filenameFromDisposition('attachment; filename="../../evil.mp4"'), 'evil.mp4');
  assert.equal(MG.filenameFromDisposition('inline'), '');
  assert.equal(MG.filenameFromDisposition(''), '');
  assert.equal(MG.filenameFromDisposition(null), '');
});

test('isIgnorableContentType: html/json/js/css/шрифты', () => {
  for (const ct of ['text/html; charset=utf-8', 'application/xhtml+xml', 'application/json', 'text/javascript',
    'application/javascript', 'text/css', 'font/woff2', 'application/font-woff', 'application/x-font-ttf']) {
    assert.equal(MG.isIgnorableContentType(ct), true, ct);
  }
  for (const ct of ['video/mp4', 'audio/mpeg', 'image/png', 'application/octet-stream', 'application/vnd.apple.mpegurl', '', null]) {
    assert.equal(MG.isIgnorableContentType(ct), false, String(ct));
  }
});

test('candidateFromHeaders: kind по MIME, sizeBytes, имя из content-disposition, pending', () => {
  // URL без расширения, вид подтверждён content-type → pending
  const a = MG.candidateFromHeaders('https://cdn.example.test/stream?id=7', [
    { name: 'Content-Type', value: 'video/mp4' },
    { name: 'Content-Length', value: '33062' },
    { name: 'Content-Disposition', value: 'attachment; filename="clip.mp4"' }
  ]);
  assert.equal(a.action, 'candidate');
  assert.deepEqual(a.candidate, {
    url: 'https://cdn.example.test/stream?id=7',
    kind: 'video',
    mime: 'video/mp4',
    mimeKind: 'video',
    sizeBytes: 33062,
    name: 'clip.mp4',
    quality: '',
    pending: true
  });

  // расширение в URL подтверждает вид → pending:false; query сохраняется
  const b = MG.candidateFromHeaders('https://cdn.example.test/music_720.mp3?token=abc#t=1', [
    { name: 'content-type', value: 'audio/mpeg' },
    { name: 'content-length', value: '33062' }
  ]);
  assert.equal(b.action, 'candidate');
  assert.equal(b.candidate.url, 'https://cdn.example.test/music_720.mp3?token=abc');
  assert.equal(b.candidate.kind, 'audio');
  assert.equal(b.candidate.mime, 'audio/mpeg');
  assert.equal(b.candidate.sizeBytes, 33062);
  assert.equal(b.candidate.pending, false);
  assert.equal(b.candidate.quality, '720p');

  // m3u8 по content-type → hls
  const hls = MG.candidateFromHeaders('https://cdn.example.test/play', [
    { name: 'content-type', value: 'application/vnd.apple.mpegurl' }
  ]);
  assert.equal(hls.candidate.kind, 'hls');
  assert.equal(hls.candidate.sizeBytes, null);
  assert.equal(hls.candidate.name, '');
});

test('candidateFromHeaders: ignorable content-type → ignore, не-медиа → skip', () => {
  // html поверх .mp4 — кандидата надо удалить
  assert.deepEqual(MG.candidateFromHeaders('https://cdn.example.test/clip.mp4', [
    { name: 'content-type', value: 'text/html; charset=utf-8' }
  ]), { action: 'ignore' });
  assert.deepEqual(MG.candidateFromHeaders('https://cdn.example.test/api/data', [
    { name: 'content-type', value: 'application/json' }
  ]), { action: 'ignore' });
  assert.deepEqual(MG.candidateFromHeaders('https://cdn.example.test/font.woff2', [
    { name: 'content-type', value: 'font/woff2' }
  ]), { action: 'ignore' });

  // URL без расширения и без медиа-MIME
  assert.deepEqual(MG.candidateFromHeaders('https://cdn.example.test/api/data', [
    { name: 'content-type', value: 'application/octet-stream' }
  ]), { action: 'skip' });
  // заголовков нет, но расширение медиа — кандидат по URL (kind из расширения)
  const byExt = MG.candidateFromHeaders('https://cdn.example.test/clip.webm', []);
  assert.equal(byExt.action, 'candidate');
  assert.equal(byExt.candidate.kind, 'video');
  assert.equal(byExt.candidate.mime, '');
  assert.equal(byExt.candidate.pending, false);
  // заголовков нет и расширения нет
  assert.deepEqual(MG.candidateFromHeaders('https://cdn.example.test/stream', []), { action: 'skip' });
  assert.deepEqual(MG.candidateFromHeaders('', []), { action: 'skip' });
});

// ── Качество ───────────────────────────────────────────────────────────────

test('guessQuality: токены и числа', () => {
  const cases = [
    ['Видео 2160p', '2160p'],
    ['movie 4K HDR', '2160p'],
    ['UHD-поток', '2160p'],
    ['1440p', '1440p'],
    ['clip 2k', '1440p'],
    ['1080p', '1080p'],
    ['FullHD', '1080p'],
    ['full hd', '1080p'],
    ['FHD', '1080p'],
    ['720p', '720p'],
    ['HD видео', '720p'],
    ['480p', '480p'],
    ['360p', '360p'],
    ['240p', '240p'],
    ['clip_1080p60', '1080p'],
    ['качество: 1080p', '1080p'],
    ['film 900p', '720p'],   // ближайшая стандартная высота
    ['film 1200p', '1080p']
  ];
  for (const [text, expected] of cases) assert.equal(MG.guessQuality(text), expected, text);
});

test('guessQuality: ложные срабатывания и мусор', () => {
  const cases = [
    'HDMI кабель',
    'width 500',
    'Video without quality',
    '100p',
    '5000p',
    '',
    null,
    'обычный текст'
  ];
  for (const text of cases) assert.equal(MG.guessQuality(text), null, String(text));
});

test('guessQualityFromUrl: путь и query', () => {
  assert.equal(MG.guessQualityFromUrl('https://cdn.example.test/video_720.mp4'), '720p');
  assert.equal(MG.guessQualityFromUrl('https://cdn.example.test/video.mp4?res=1080'), '1080p');
  assert.equal(MG.guessQualityFromUrl('https://cdn.example.test/1080/video.mp4'), '1080p');
  assert.equal(MG.guessQualityFromUrl('https://cdn.example.test/video-480-.mp4'), '480p');
  assert.equal(MG.guessQualityFromUrl('https://cdn.example.test/2160p/clip.webm'), '2160p');
  assert.equal(MG.guessQualityFromUrl('https://cdn.example.test/2024/05/video.mp4'), null);
  assert.equal(MG.guessQualityFromUrl('https://cdn.example.test/clip.mp4#v=1080'), null, 'hash не учитываем');
  assert.equal(MG.guessQualityFromUrl(''), null);
  assert.equal(MG.guessQualityFromUrl(null), null);
});

test('qualityHeight', () => {
  assert.equal(MG.qualityHeight('1080p'), 1080);
  assert.equal(MG.qualityHeight('720'), 720);
  assert.equal(MG.qualityHeight('240p'), 240);
  assert.equal(MG.qualityHeight('2160p'), 2160);
  assert.equal(MG.qualityHeight('best'), null);
  assert.equal(MG.qualityHeight('поток'), null);
  assert.equal(MG.qualityHeight(''), null);
  assert.equal(MG.qualityHeight(null), null);
  assert.equal(MG.qualityHeight(undefined), null);
  assert.equal(MG.qualityHeight(720), 720);
});

// ── srcset ─────────────────────────────────────────────────────────────────

test('parseSrcset: дескрипторы w и x', () => {
  assert.deepEqual(MG.parseSrcset('a.jpg 480w, b.jpg 1024w'), [
    { url: 'a.jpg', w: 480, d: null },
    { url: 'b.jpg', w: 1024, d: null }
  ]);
  assert.deepEqual(MG.parseSrcset('a.jpg 1x, b.jpg 2x'), [
    { url: 'a.jpg', w: null, d: 1 },
    { url: 'b.jpg', w: null, d: 2 }
  ]);
  assert.deepEqual(MG.parseSrcset('a.jpg 480w 2x'), [{ url: 'a.jpg', w: 480, d: 2 }]);
  assert.deepEqual(MG.parseSrcset('  a.jpg  ),  b.jpg 800w, c.jpg'), [
    { url: 'a.jpg', w: null, d: null },
    { url: 'b.jpg', w: 800, d: null },
    { url: 'c.jpg', w: null, d: null }
  ]);
});

test('parseSrcset: запятые внутри URL не ломают разбор', () => {
  const list = MG.parseSrcset('https://cdn.example.test/img/a,b.jpg 480w, https://cdn.example.test/img/c.jpg 960w');
  assert.equal(list.length, 2);
  assert.equal(list[0].url, 'https://cdn.example.test/img/a,b.jpg');
  assert.equal(list[0].w, 480);
  assert.equal(list[1].url, 'https://cdn.example.test/img/c.jpg');
});

test('parseSrcset: пустой ввод', () => {
  assert.deepEqual(MG.parseSrcset(''), []);
  assert.deepEqual(MG.parseSrcset('   '), []);
  assert.deepEqual(MG.parseSrcset(null), []);
  assert.deepEqual(MG.parseSrcset('single.jpg'), [{ url: 'single.jpg', w: null, d: null }]);
});

test('pickSrcset: максимум w, затем d, затем последний', () => {
  assert.equal(MG.pickSrcset('a.jpg 480w, b.jpg 1024w, c.jpg 800w'), 'b.jpg');
  assert.equal(MG.pickSrcset('a.jpg 1x, b.jpg 2x'), 'b.jpg');
  assert.equal(MG.pickSrcset('a.jpg 800w, b.jpg 800w'), 'b.jpg');
  assert.equal(MG.pickSrcset('a.jpg 800w, b.jpg 800w 2x'), 'b.jpg');
  assert.equal(MG.pickSrcset('a.jpg, b.jpg'), 'b.jpg');
  assert.equal(MG.pickSrcset('a.jpg 2x, b.jpg'), 'a.jpg');
  assert.equal(MG.pickSrcset(''), null);
  assert.equal(MG.pickSrcset(null), null);
});

// ── Имя файла ──────────────────────────────────────────────────────────────

test('sanitizeFilename: запрещённые символы, пробелы, хвосты', () => {
  assert.equal(MG.sanitizeFilename('a/b\\c:d*e?"f<g>h|i'), 'abcdefghi');
  assert.equal(MG.sanitizeFilename('  много   пробелов  '), 'много пробелов');
  assert.equal(MG.sanitizeFilename('имя...  '), 'имя');
  assert.equal(MG.sanitizeFilename('строка\u0000с\u001fуправлением'), 'строка с управлением');
  assert.equal(MG.sanitizeFilename('', 150), '');
  assert.equal(MG.sanitizeFilename(null), '');
});

test('sanitizeFilename: обрезка и зарезервированные имена Windows', () => {
  assert.equal(MG.sanitizeFilename('x'.repeat(200)).length, 150);
  assert.equal(MG.sanitizeFilename('abcdef', 4), 'abcd');
  assert.equal(MG.sanitizeFilename('CON'), '_CON');
  assert.equal(MG.sanitizeFilename('con.txt'), '_con.txt');
  assert.equal(MG.sanitizeFilename('NUL'), '_NUL');
  assert.equal(MG.sanitizeFilename('COM1'), '_COM1');
  assert.equal(MG.sanitizeFilename('lpt9.log'), '_lpt9.log');
  assert.equal(MG.sanitizeFilename('console'), 'console');
});

test('buildFilename: шаблон, пустое качество, расширение', () => {
  const d = new Date(2026, 0, 5);
  assert.equal(
    MG.buildFilename({ name: 'video', quality: '1080p', ext: 'mp4', template: '{name}_{quality}' }),
    'video_1080p.mp4'
  );
  assert.equal(
    MG.buildFilename({ name: 'video', quality: '', ext: 'mp4', template: '{name}_{quality}' }),
    'video.mp4'
  );
  assert.equal(
    MG.buildFilename({ name: 'video', quality: null, ext: 'mp4', template: '{name}_{quality}' }),
    'video.mp4'
  );
  assert.equal(
    MG.buildFilename({ name: 'video', quality: '720p', ext: 'mp4', template: '{name}' }),
    'video.mp4'
  );
  assert.equal(
    MG.buildFilename({ name: 'video', quality: '1080p', ext: 'mp4', template: '{name} - {quality} - {domain} - {date}', domain: 'youtube.com', date: d }),
    'video - 1080p - youtube.com - 2026-01-05.mp4'
  );
  assert.equal(
    MG.buildFilename({ name: 'video', quality: '1080p', ext: 'mp4', template: '{name} {quality}', domain: 'youtube.com' }),
    'video 1080p.mp4'
  );
  // расширение уже есть в имени — не дублируем
  assert.equal(
    MG.buildFilename({ name: 'video.mp4', quality: '', ext: 'mp4', template: '{name}_{quality}' }),
    'video.mp4'
  );
  assert.equal(
    MG.buildFilename({ name: 'video', quality: 'stream', ext: '.mp3', template: '{name}_{quality}' }),
    'video_stream.mp3'
  );
  // шаблон по умолчанию
  assert.equal(MG.buildFilename({ name: 'clip', quality: '480p', ext: 'webm' }), 'clip_480p.webm');
  // без расширения
  assert.equal(MG.buildFilename({ name: 'clip', quality: '', ext: '', template: '{name}' }), 'clip');
  // мусор в имени чистится
  assert.equal(MG.buildFilename({ name: 'a/b:c*', quality: '720p', ext: 'mp4', template: '{name}_{quality}' }), 'abc_720p.mp4');
  // пустое имя → media
  assert.equal(MG.buildFilename({ name: '', quality: '', ext: 'jpg', template: '{name}' }), 'media.jpg');
  // качество уже есть в имени — не дублируем: clip_360p.mp4, а не clip_360p_360p.mp4
  assert.equal(MG.buildFilename({ name: 'clip_360p', quality: '360p', ext: 'mp4', template: '{name}_{quality}' }), 'clip_360p.mp4');
  assert.equal(MG.buildFilename({ name: 'clip 720p', quality: '720p', ext: 'mp4', template: '{name}_{quality}' }), 'clip 720p.mp4');
  // но 360 внутри слова — не совпадение: имя должно получить качество
  assert.equal(MG.buildFilename({ name: 'clip_3600', quality: '360p', ext: 'mp4', template: '{name}_{quality}' }), 'clip_3600_360p.mp4');
  // длинное имя обрезается, расширение сохраняется
  const long = MG.buildFilename({ name: 'y'.repeat(300), quality: '1080p', ext: 'mp4', template: '{name}_{quality}' });
  assert.ok(long.length <= 150, 'длина ' + long.length);
  assert.ok(long.endsWith('.mp4'));
});

// ── Размер, имена, расширения ──────────────────────────────────────────────

test('humanSize', () => {
  assert.equal(MG.humanSize(44160000), '42.1 МБ');
  assert.equal(MG.humanSize(870400), '850 КБ');
  assert.equal(MG.humanSize(1288490188), '1.2 ГБ');
  assert.equal(MG.humanSize(0), '0 Б');
  assert.equal(MG.humanSize(512), '512 Б');
  assert.equal(MG.humanSize(1024), '1 КБ');
  assert.equal(MG.humanSize(null), null);
  assert.equal(MG.humanSize(undefined), null);
  assert.equal(MG.humanSize(-1), null);
  assert.equal(MG.humanSize('abc'), null);
});

test('guessNameFromUrl', () => {
  assert.equal(MG.guessNameFromUrl('https://cdn.example.test/a/My%20Video.mp4?t=1'), 'My Video');
  assert.equal(MG.guessNameFromUrl('https://cdn.example.test/a/photo.jpg#x'), 'photo');
  assert.equal(MG.guessNameFromUrl('https://cdn.example.test/'), null);
  assert.equal(MG.guessNameFromUrl('https://cdn.example.test/a/'), null);
  assert.equal(MG.guessNameFromUrl('media/clip.webm'), 'clip');
  assert.equal(MG.guessNameFromUrl('https://cdn.example.test/watch'), 'watch');
  assert.equal(MG.guessNameFromUrl(''), null);
  assert.equal(MG.guessNameFromUrl(null), null);
});

test('extensionFromMime', () => {
  const cases = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/flac': 'flac',
    'audio/aac': 'aac',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'video/mp2t': 'ts',
    'application/vnd.apple.mpegurl': 'm3u8'
  };
  for (const [mime, ext] of Object.entries(cases)) assert.equal(MG.extensionFromMime(mime), ext, mime);
  assert.equal(MG.extensionFromMime('audio/mp4; codecs="mp4a.40.2"'), 'm4a');
  assert.equal(MG.extensionFromMime('text/plain'), '');
  assert.equal(MG.extensionFromMime(null), '');
});

// ── Настройки и мелочи ─────────────────────────────────────────────────────

test('normalizeSettings: дефолты и отбрасывание лишних ключей', () => {
  const s = MG.normalizeSettings(undefined);
  assert.deepEqual(s, MG.DEFAULTS);
  assert.deepEqual(MG.normalizeSettings({}), MG.DEFAULTS);
  assert.deepEqual(Object.keys(s).sort(), Object.keys(MG.DEFAULTS).sort());
  const withExtra = MG.normalizeSettings({ foo: 1, bar: 'x' });
  assert.equal('foo' in withExtra, false);
  assert.equal('bar' in withExtra, false);
});

test('normalizeSettings: невалидные значения заменяются дефолтными', () => {
  const s = MG.normalizeSettings({
    folder: 42,
    askWhereToSave: 'yes',
    autoBest: 0,
    preferredQuality: '999',
    musicFirst: null,
    preferredAudioFormat: 'wav2',
    showImages: 'true',
    minImageSize: 'abc',
    showNetwork: 1,
    notifications: undefined,
    filenameTemplate: '   '
  });
  assert.deepEqual(s, MG.DEFAULTS);
});

test('normalizeSettings: валидные значения и диапазоны', () => {
  const ok = MG.normalizeSettings({
    folder: 'Видео/С сайтов',
    askWhereToSave: true,
    autoBest: false,
    preferredQuality: 1080,
    musicFirst: false,
    preferredAudioFormat: 'MP3',
    showImages: false,
    minImageSize: 256,
    showNetwork: false,
    notifications: false,
    filenameTemplate: '{domain}-{name}-{date}-{quality}'
  });
  assert.equal(ok.folder, 'Видео/С сайтов');
  assert.equal(ok.askWhereToSave, true);
  assert.equal(ok.autoBest, false);
  assert.equal(ok.preferredQuality, '1080');
  assert.equal(ok.musicFirst, false);
  assert.equal(ok.preferredAudioFormat, 'mp3');
  assert.equal(ok.showImages, false);
  assert.equal(ok.minImageSize, 256);
  assert.equal(ok.showNetwork, false);
  assert.equal(ok.notifications, false);
  assert.equal(ok.filenameTemplate, '{domain}-{name}-{date}-{quality}');

  assert.equal(MG.normalizeSettings({ minImageSize: 5 }).minImageSize, 32);
  assert.equal(MG.normalizeSettings({ minImageSize: 5000 }).minImageSize, 1024);
  assert.equal(MG.normalizeSettings({ minImageSize: 120.6 }).minImageSize, 121);
  assert.equal(MG.normalizeSettings({ preferredQuality: 'best' }).preferredQuality, 'best');
  assert.equal(MG.normalizeSettings({ preferredAuditFormat: 'x' }).preferredAudioFormat, 'any');
  assert.equal(MG.normalizeSettings({ filenameTemplate: 'x'.repeat(500) }).filenameTemplate.length, 100);
});

test('normalizeSettings: папка чистится от «..», слэшей и двоеточий', () => {
  assert.equal(MG.normalizeSettings({ folder: '..' }).folder, '');
  assert.equal(MG.normalizeSettings({ folder: '' }).folder, '');
  assert.equal(MG.normalizeSettings({ folder: 'Media/../Grab' }).folder, 'Media/Grab');
  assert.equal(MG.normalizeSettings({ folder: '/Media Grab/' }).folder, 'Media Grab');
  assert.equal(MG.normalizeSettings({ folder: 'C:\\Видео' }).folder, 'C/Видео');
  assert.equal(MG.normalizeSettings({ folder: 'a'.repeat(200) }).folder.length, 60);
});

test('sanitizeFolder: вложенные папки и зарезервированные имена', () => {
  assert.equal(MG.sanitizeFolder('Видео/Музыка'), 'Видео/Музыка');
  assert.equal(MG.sanitizeFolder('con/aux'), '_con/_aux');
  assert.equal(MG.sanitizeFolder(null), '');
  assert.equal(MG.sanitizeFolder('a//b'), 'a/b');
});

test('normalizeUrl / formatDate', () => {
  assert.equal(MG.normalizeUrl('https://example.test/a.mp4?x=1#t=5'), 'https://example.test/a.mp4?x=1');
  assert.equal(MG.normalizeUrl('  https://example.test/a.mp4  '), 'https://example.test/a.mp4');
  assert.equal(MG.normalizeUrl('https://example.test/a.mp4#'), 'https://example.test/a.mp4');
  assert.equal(MG.normalizeUrl(null), '');
  assert.equal(MG.normalizeUrl(undefined), '');

  // якорь не делает страницу другой: после normalizeUrl URL равны (tabs.onUpdated не сбрасывает вкладку)
  assert.equal(
    MG.normalizeUrl('https://example.test/page#reviews'),
    MG.normalizeUrl('https://example.test/page#top')
  );
  assert.equal(MG.normalizeUrl('https://example.test/page#reviews'), MG.normalizeUrl('https://example.test/page'));
  // а другой путь или query — уже другая страница
  assert.notEqual(MG.normalizeUrl('https://example.test/page#a'), MG.normalizeUrl('https://example.test/other'));
  assert.notEqual(MG.normalizeUrl('https://example.test/page?v=1'), MG.normalizeUrl('https://example.test/page?v=2'));

  assert.equal(MG.formatDate(new Date(2026, 11, 27)), '2026-12-27');
  assert.equal(MG.formatDate(new Date(2026, 0, 5)), '2026-01-05');
  assert.match(MG.formatDate('не дата'), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(MG.formatDate(), /^\d{4}-\d{2}-\d{2}$/);
});

test('hash детерминирован, uid уникален', () => {
  assert.equal(MG.hash('https://example.test/a.mp4'), MG.hash('https://example.test/a.mp4'));
  assert.notEqual(MG.hash('https://example.test/a.mp4'), MG.hash('https://example.test/b.mp4'));
  assert.equal(typeof MG.hash(''), 'number');
  assert.equal(typeof MG.hash(null), 'number');

  const set = new Set();
  for (let i = 0; i < 2000; i++) set.add(MG.uid());
  assert.equal(set.size, 2000);
});

test('ERRORS: русские тексты для всех ключевых ошибок', () => {
  for (const key of ['drm', 'encrypted', 'blobMse', 'net', 'http403', 'http404', 'playlist', 'noSegments', 'memory',
    'multiInit', 'interrupted', 'badUrl']) {
    const text = MG.ERRORS[key];
    assert.equal(typeof text, 'string', key);
    assert.ok(text.length > 10, key);
    assert.match(text, /[а-яё]/i, key);
  }
  assert.match(MG.ERRORS.drm, /DRM/);
  assert.match(MG.ERRORS.blobMse, /MSE|MediaSource/);
  assert.match(MG.ERRORS.http403, /403/);
  assert.match(MG.ERRORS.http404, /404/);
  assert.match(MG.ERRORS.multiInit, /init/i);
  assert.match(MG.ERRORS.interrupted, /выгружена/i);
  assert.match(MG.ERRORS.badUrl, /http/i);
});

test('sniffSegmentExt: 0x47 → ts, ftyp/styp → mp4, иначе пусто', () => {
  // MPEG-TS: первый байт 0x47
  assert.equal(MG.sniffSegmentExt(new Uint8Array([0x47, 0x40, 0x00, 0x10])), 'ts');
  assert.equal(MG.sniffSegmentExt(new Uint8Array([0x47])), 'ts');
  // fMP4: [size(4)] 'f' 't' 'y' 'p'
  const ftyp = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
  assert.equal(MG.sniffSegmentExt(ftyp), 'mp4');
  // fMP4-сегмент с 'styp'
  const styp = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x73, 0x74, 0x79, 0x70, 0x6d, 0x73, 0x64, 0x68]);
  assert.equal(MG.sniffSegmentExt(styp), 'mp4');
  // непонятные данные
  assert.equal(MG.sniffSegmentExt(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), '');
  assert.equal(MG.sniffSegmentExt(new Uint8Array([])), '');
  assert.equal(MG.sniffSegmentExt(null), '');
  assert.equal(MG.sniffSegmentExt(undefined), '');
  // ArrayBuffer тоже принимается
  assert.equal(MG.sniffSegmentExt(ftyp.buffer), 'mp4');
});
