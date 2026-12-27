import test from 'node:test';
import assert from 'node:assert/strict';
import { MG } from './_load.mjs';

const S = (over) => Object.assign({}, MG.DEFAULTS, over || {});

const video = (url, height, extra) => Object.assign({ url, kind: 'video', height, source: 'dom', fromElement: true }, extra || {});
const audio = (url, extra) => Object.assign({ url, kind: 'audio', source: 'dom', fromElement: true }, extra || {});
const hls = (url, extra) => Object.assign({ url, kind: 'hls', source: 'network', fromElement: false }, extra || {});
const image = (url, width, height, extra) => Object.assign({ url, kind: 'image', width, height, source: 'dom', fromElement: true }, extra || {});

// ── autoPick ───────────────────────────────────────────────────────────────

test('autoPick: musicFirst — при наличии аудио берём аудио', () => {
  const items = [
    video('https://cdn.example.test/movie_1080.mp4', 1080),
    audio('https://cdn.example.test/song.mp3')
  ];
  const res = MG.autoPick(items, S({ musicFirst: true }));
  assert.equal(res.item.url, 'https://cdn.example.test/song.mp3');
  assert.equal(res.why, 'аудио · mp3');
});

test('autoPick: musicFirst=false — сначала видео', () => {
  const items = [
    video('https://cdn.example.test/movie_1080.mp4', 1080),
    audio('https://cdn.example.test/song.mp3')
  ];
  const res = MG.autoPick(items, S({ musicFirst: false }));
  assert.equal(res.item.url, 'https://cdn.example.test/movie_1080.mp4');
  assert.equal(res.why, '1080p · mp4');
});

test('autoPick: приоритет формата аудио (preferredAudioFormat=mp3)', () => {
  const items = [
    audio('https://cdn.example.test/song.m4a', { bitrate: 320000 }),
    audio('https://cdn.example.test/song.mp3', { bitrate: 128000 })
  ];
  const res = MG.autoPick(items, S({ preferredAudioFormat: 'mp3' }));
  assert.equal(res.item.url, 'https://cdn.example.test/song.mp3');
  assert.equal(res.why, 'аудио · mp3');

  // без предпочтения — по битрейту
  const res2 = MG.autoPick(items, S({ preferredAudioFormat: 'any' }));
  assert.equal(res2.item.url, 'https://cdn.example.test/song.m4a');
  assert.equal(res2.why, 'аудио · m4a');

  // формат из mime, если в URL расширения нет
  const byMime = MG.autoPick([
    audio('https://cdn.example.test/download?id=1', { mime: 'audio/mpeg', bitrate: 64000 }),
    audio('https://cdn.example.test/download?id=2', { mime: 'audio/mp4', bitrate: 256000 })
  ], S({ preferredAudioFormat: 'mp3' }));
  assert.equal(byMime.item.url, 'https://cdn.example.test/download?id=1');
});

test('autoPick: аудио — битрейт, затем размер, затем DOM, длина URL ни при чём', () => {
  const long = 'https://cdn.example.test/' + 'очень-длинный-путь/'.repeat(20) + 'a.mp3';
  const short = 'https://cdn.example.test/b.mp3';
  // длинный URL не должен выигрывать сам по себе
  let res = MG.autoPick([audio(long), audio(short, { bitrate: 1 })], S());
  assert.equal(res.item.url, short);
  // одинаковый битрейт → размер
  res = MG.autoPick([audio(long, { sizeBytes: 100 }), audio(short, { sizeBytes: 200 })], S());
  assert.equal(res.item.url, short);
  // одинаковый размер → DOM важнее сети
  res = MG.autoPick([
    audio(long, { source: 'network', fromElement: false }),
    audio(short, { source: 'dom' })
  ], S());
  assert.equal(res.item.url, short);
});

test('autoPick: качество 1080 при наличии 2160/720/1080', () => {
  const items = [
    video('https://cdn.example.test/v_2160.mp4', 2160),
    video('https://cdn.example.test/v_720.mp4', 720),
    video('https://cdn.example.test/v_1080.mp4', 1080)
  ];
  const res = MG.autoPick(items, S({ musicFirst: false, preferredQuality: '1080' }));
  assert.equal(res.item.url, 'https://cdn.example.test/v_1080.mp4');
  assert.equal(res.why, '1080p · mp4');
});

test('autoPick: 1080 нет → 720 (даже если есть 2160)', () => {
  const items = [
    video('https://cdn.example.test/v_2160.mp4', 2160),
    video('https://cdn.example.test/v_720.mp4', 720)
  ];
  const res = MG.autoPick(items, S({ musicFirst: false, preferredQuality: '1080' }));
  assert.equal(res.item.url, 'https://cdn.example.test/v_720.mp4');
});

test('autoPick: preferredQuality=best — максимальная высота', () => {
  const items = [
    video('https://cdn.example.test/v_720.mp4', 720),
    video('https://cdn.example.test/v_2160.mp4', 2160),
    video('https://cdn.example.test/v_1080.mp4', 1080)
  ];
  const res = MG.autoPick(items, S({ musicFirst: false, preferredQuality: 'best' }));
  assert.equal(res.item.url, 'https://cdn.example.test/v_2160.mp4');
  assert.equal(res.why, '2160p · mp4');
});

test('autoPick: число больше всех высот → берём минимальную высоту выше запрошенной', () => {
  const items = [
    video('https://cdn.example.test/v_1080.mp4', 1080),
    video('https://cdn.example.test/v_720.mp4', 720)
  ];
  const res = MG.autoPick(items, S({ musicFirst: false, preferredQuality: '480' }));
  assert.equal(res.item.url, 'https://cdn.example.test/v_720.mp4');
});

test('autoPick: равенство высот — по битрейту, затем размеру, затем DOM', () => {
  const items = [
    video('https://cdn.example.test/a.mp4', 1080, { bitrate: 1000, sizeBytes: 999 }),
    video('https://cdn.example.test/b.mp4', 1080, { bitrate: 3000, sizeBytes: 100 }),
    video('https://cdn.example.test/c.mp4', 1080, { bitrate: 3000, sizeBytes: 500 })
  ];
  let res = MG.autoPick(items, S({ musicFirst: false }));
  assert.equal(res.item.url, 'https://cdn.example.test/c.mp4');

  res = MG.autoPick([
    video('https://cdn.example.test/net.mp4', 1080, { bitrate: 3000, source: 'network', fromElement: false }),
    video('https://cdn.example.test/dom.mp4', 1080, { bitrate: 3000, source: 'dom' })
  ], S({ musicFirst: false }));
  assert.equal(res.item.url, 'https://cdn.example.test/dom.mp4');
});

test('autoPick: элементы без высоты — в конец', () => {
  const items = [
    { url: 'https://cdn.example.test/unknown', kind: 'video', source: 'network' },
    video('https://cdn.example.test/v_480.mp4', 480)
  ];
  const res = MG.autoPick(items, S({ musicFirst: false, preferredQuality: '1080' }));
  assert.equal(res.item.url, 'https://cdn.example.test/v_480.mp4');
  // без известных высот берётся хоть что-то
  const onlyUnknown = MG.autoPick([{ url: 'https://cdn.example.test/unknown', kind: 'video' }], S({ musicFirst: false, preferredQuality: '1080' }));
  assert.equal(onlyUnknown.item.url, 'https://cdn.example.test/unknown');
  assert.equal(onlyUnknown.why, 'видео');
});

test('autoPick: качество из поля quality (когда height не задан)', () => {
  const items = [
    { url: 'https://cdn.example.test/a.mp4', kind: 'video', quality: '720p', source: 'dom' },
    { url: 'https://cdn.example.test/b.mp4', kind: 'video', quality: '1080p', source: 'dom' }
  ];
  const res = MG.autoPick(items, S({ musicFirst: false, preferredQuality: '1080' }));
  assert.equal(res.item.url, 'https://cdn.example.test/b.mp4');
  assert.equal(res.why, '1080p · mp4');
});

test('autoPick: только картинки', () => {
  const items = [
    image('https://cdn.example.test/small.jpg', 320, 200),
    image('https://cdn.example.test/big.jpg', 1920, 1080),
    image('https://cdn.example.test/mid.jpg', 800, 600)
  ];
  const res = MG.autoPick(items, S());
  assert.equal(res.item.url, 'https://cdn.example.test/big.jpg');
  assert.equal(res.why, 'картинка · 1920×1080');
});

test('autoPick: showImages=false скрывает картинки', () => {
  const items = [image('https://cdn.example.test/big.jpg', 1920, 1080)];
  assert.equal(MG.autoPick(items, S({ showImages: false })), null);
  assert.ok(MG.autoPick(items, S({ showImages: true })));

  // но видео при этом остаётся
  const mixed = [image('https://cdn.example.test/big.jpg', 1920, 1080), video('https://cdn.example.test/v.mp4', 720)];
  const res = MG.autoPick(mixed, S({ showImages: false }));
  assert.equal(res.item.url, 'https://cdn.example.test/v.mp4');
});

test('autoPick: hls — после видео, до аудио; why «поток · 1080p»', () => {
  const stream = hls('https://cdn.example.test/master.m3u8', { quality: '1080p' });
  const res = MG.autoPick([stream], S());
  assert.equal(res.item.url, stream.url);
  assert.equal(res.why, 'поток · 1080p');

  const resNoQ = MG.autoPick([hls('https://cdn.example.test/master.m3u8')], S());
  assert.equal(resNoQ.why, 'поток');

  // видео важнее потока
  const both = MG.autoPick([stream, video('https://cdn.example.test/v.mp4', 480)], S({ musicFirst: false }));
  assert.equal(both.item.url, 'https://cdn.example.test/v.mp4');

  // поток важнее аудио
  const streamAndAudio = MG.autoPick([stream, audio('https://cdn.example.test/a.mp3')], S({ musicFirst: false }));
  assert.equal(streamAndAudio.item.url, stream.url);
});

test('autoPick: аудио без musicFirst — после потока, но до картинок', () => {
  const res = MG.autoPick([
    image('https://cdn.example.test/big.jpg', 1920, 1080),
    audio('https://cdn.example.test/a.ogg')
  ], S({ musicFirst: false }));
  assert.equal(res.item.url, 'https://cdn.example.test/a.ogg');
  assert.equal(res.why, 'аудио · ogg');
});

test('autoPick: пустой список, мусор и вид из URL', () => {
  assert.equal(MG.autoPick([], S()), null);
  assert.equal(MG.autoPick(null, S()), null);
  assert.equal(MG.autoPick([null, undefined, {}], S()), null);

  // kind не задан — определяется по URL
  const res = MG.autoPick([{ url: 'https://cdn.example.test/track.mp3' }], S());
  assert.equal(res.item.url, 'https://cdn.example.test/track.mp3');
  assert.equal(res.why, 'аудио · mp3');

  // аудио без расширения и mime
  const unknownFmt = MG.autoPick([{ url: 'https://cdn.example.test/stream', kind: 'audio' }], S());
  assert.equal(unknownFmt.why, 'аудио');
});

test('autoPick: настройки по умолчанию, если не переданы', () => {
  const items = [audio('https://cdn.example.test/a.mp3'), video('https://cdn.example.test/v.mp4', 1080)];
  const res = MG.autoPick(items);
  assert.equal(res.item.url, 'https://cdn.example.test/a.mp3'); // musicFirst=true по умолчанию
});

// ── mergeItems ─────────────────────────────────────────────────────────────

test('mergeItems: дедуп по URL, DOM-версия приоритетнее, из сети добираются mime/sizeBytes', () => {
  const dom = [
    { url: 'https://cdn.example.test/video.mp4', kind: 'video', height: 1080, width: 1920, poster: 'https://cdn.example.test/p.jpg', fromElement: true },
    { url: 'https://cdn.example.test/video.mp4#t=5', kind: 'video', height: 1080, fromElement: true }
  ];
  const net = [
    { url: 'https://cdn.example.test/video.mp4', kind: 'video', mime: 'video/mp4', sizeBytes: 1048576, source: 'network', pending: false },
    { url: 'https://cdn.example.test/stream.m3u8', kind: 'hls', source: 'network', quality: '1080p' }
  ];
  const res = MG.mergeItems(dom, net, MG.DEFAULTS);
  assert.equal(res.length, 2);

  const v = res[0];
  assert.equal(v.kind, 'video');
  assert.equal(v.url, 'https://cdn.example.test/video.mp4');
  assert.equal(v.source, 'dom');
  assert.equal(v.fromElement, true);
  assert.equal(v.poster, 'https://cdn.example.test/p.jpg');
  assert.equal(v.height, 1080);
  assert.equal(v.width, 1920);
  assert.equal(v.mime, 'video/mp4');
  assert.equal(v.sizeBytes, 1048576);
  assert.equal('pending' in v, false);
  assert.ok(v.id);

  const s = res[1];
  assert.equal(s.kind, 'hls');
  assert.equal(s.source, 'network');
  assert.equal(s.fromElement, false);
  assert.ok(s.id);
  assert.notEqual(s.id, v.id);
});

test('mergeItems: showNetwork=false убирает только сетевые элементы', () => {
  const dom = [{ url: 'https://cdn.example.test/a.mp4', kind: 'video', fromElement: true }];
  const net = [{ url: 'https://cdn.example.test/b.mp4', kind: 'video', source: 'network' }];
  assert.equal(MG.mergeItems(dom, net, MG.DEFAULTS).length, 2);
  const res = MG.mergeItems(dom, net, S({ showNetwork: false }));
  assert.equal(res.length, 1);
  assert.equal(res[0].url, 'https://cdn.example.test/a.mp4');
  // сетевая версия того же URL не должна исчезать из-за showNetwork=false? — элемент остаётся DOM-версией
  const same = MG.mergeItems(dom, [{ url: 'https://cdn.example.test/a.mp4', kind: 'video', mime: 'video/mp4', source: 'network' }], S({ showNetwork: false }));
  assert.equal(same.length, 1);
  assert.equal(same[0].mime, undefined);
});

test('mergeItems: showImages=false убирает картинки', () => {
  const dom = [
    { url: 'https://cdn.example.test/a.mp4', kind: 'video', fromElement: true },
    { url: 'https://cdn.example.test/i.jpg', kind: 'image', width: 800, height: 600, fromElement: true }
  ];
  const res = MG.mergeItems(dom, [], S({ showImages: false }));
  assert.equal(res.length, 1);
  assert.equal(res[0].kind, 'video');
  assert.equal(MG.mergeItems(dom, [], S({ showImages: true })).length, 2);
});

test('mergeItems: minImageSize и gif-исключение', () => {
  const dom = [
    { url: 'https://cdn.example.test/icon.png', kind: 'image', width: 32, height: 32 },
    { url: 'https://cdn.example.test/banner.jpg', kind: 'image', width: 160, height: 90 },
    { url: 'https://cdn.example.test/wide.png', kind: 'image', width: 400, height: 24 },
    { url: 'https://cdn.example.test/anim.gif', kind: 'image', width: 80, height: 80 },
    { url: 'https://cdn.example.test/pixel.gif', kind: 'image', width: 16, height: 16 },
    { url: 'https://cdn.example.test/nosize.webp', kind: 'image' }
  ];
  const urls = MG.mergeItems(dom, [], S({ minImageSize: 120 })).map((i) => i.url);
  assert.deepEqual(urls.sort(), [
    'https://cdn.example.test/anim.gif',
    'https://cdn.example.test/banner.jpg',
    'https://cdn.example.test/nosize.webp',
    'https://cdn.example.test/wide.png'
  ]);
});

test('mergeItems: data: и blob: скрываются, кроме blob с isBlob', () => {
  const dom = [
    { url: 'data:image/png;base64,AAAA', kind: 'image' },
    { url: 'blob:https://example.test/1', kind: 'image' },
    { url: 'blob:https://example.test/2', kind: 'video', isBlob: true },
    { url: 'https://cdn.example.test/ok.mp4', kind: 'video' }
  ];
  const res = MG.mergeItems(dom, [{ url: 'data:video/mp4;base64,AAAA', kind: 'video', source: 'network' }], MG.DEFAULTS);
  assert.deepEqual(res.map((i) => i.url).sort(), [
    'blob:https://example.test/2',
    'https://cdn.example.test/ok.mp4'
  ]);
});

test('mergeItems: сортировка видео → потоки → аудио → картинки', () => {
  const dom = [
    { url: 'https://cdn.example.test/i1.jpg', kind: 'image', width: 320, height: 240 },
    { url: 'https://cdn.example.test/i2.jpg', kind: 'image', width: 1920, height: 1080 },
    { url: 'https://cdn.example.test/a1.mp3', kind: 'audio', bitrate: 128000 },
    { url: 'https://cdn.example.test/a2.mp3', kind: 'audio', bitrate: 320000 },
    { url: 'https://cdn.example.test/v720.mp4', kind: 'video', height: 720 },
    { url: 'https://cdn.example.test/v1080.mp4', kind: 'video', height: 1080 }
  ];
  const net = [
    { url: 'https://cdn.example.test/master.m3u8', kind: 'hls', source: 'network', quality: '1080p' }
  ];
  const res = MG.mergeItems(dom, net, MG.DEFAULTS);
  assert.deepEqual(res.map((i) => i.url), [
    'https://cdn.example.test/v1080.mp4',
    'https://cdn.example.test/v720.mp4',
    'https://cdn.example.test/master.m3u8',
    'https://cdn.example.test/a2.mp3',
    'https://cdn.example.test/a1.mp3',
    'https://cdn.example.test/i2.jpg',
    'https://cdn.example.test/i1.jpg'
  ]);
});

test('mergeItems: DOM-версия без вида отбрасывается, если вид не определяется', () => {
  const res = MG.mergeItems([{ url: 'https://cdn.example.test/page.html' }], [], MG.DEFAULTS);
  assert.equal(res.length, 0);
  const derived = MG.mergeItems([{ url: 'https://cdn.example.test/clip.mp4' }], [], MG.DEFAULTS);
  assert.equal(derived.length, 1);
  assert.equal(derived[0].kind, 'video');
  assert.equal(derived[0].source, 'dom');
});

test('mergeItems: пустые входы и настройки по умолчанию', () => {
  assert.deepEqual(MG.mergeItems([], [], undefined), []);
  assert.deepEqual(MG.mergeItems(null, null, null), []);
  const res = MG.mergeItems([{ url: 'https://cdn.example.test/clip.mp4', kind: 'video', fromElement: true }], [], undefined);
  assert.equal(res.length, 1);
});
