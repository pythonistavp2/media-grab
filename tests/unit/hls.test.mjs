import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { MG } from './_load.mjs';

const MASTER_URL = 'https://cdn.example.test/hls/video/master.m3u8';
const MEDIA_URL = 'https://cdn.example.test/hls/video/1080/index.m3u8';

const MASTER = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Русский",LANGUAGE="ru",DEFAULT=YES,AUTOSELECT=YES,URI="audio/ru.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",DEFAULT=NO,URI="/abs/en.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Muxed",DEFAULT=NO
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Русские",URI="subs/ru.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.42e00a,mp4a.40.2"
360p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="aud",FRAME-RATE=29.97
1080p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,AUDIO="aud"
720/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=3840x2160,AUDIO="aud"
2160/index.m3u8
`;

const MEDIA = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:10
#EXT-X-MEDIA-SEQUENCE:5
#EXT-X-MAP:URI="init.mp4"
#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x0000000000000000000000000000000A
#EXTINF:9.009,
seg0.m4s
#EXTINF:9.009,
seg1.m4s
#EXT-X-BYTERANGE:1000@0
#EXTINF:4.0,
all.ts
#EXT-X-BYTERANGE:500
#EXTINF:4.0,
all.ts
#EXT-X-KEY:METHOD=NONE
#EXTINF:3.0,
plain.ts
#EXT-X-ENDLIST
`;

// ── parseM3u8: master ──────────────────────────────────────────────────────

test('parseM3u8: master — варианты, сортировка, относительные URL', () => {
  const meta = MG.parseM3u8(MASTER, MASTER_URL);
  assert.equal(meta.type, 'master');
  assert.equal(meta.variants.length, 4);
  // по высоте убыв., затем по битрейту убыв.
  assert.deepEqual(meta.variants.map((v) => v.height), [2160, 1080, 720, 360]);

  const v2160 = meta.variants[0];
  assert.equal(v2160.url, 'https://cdn.example.test/hls/video/2160/index.m3u8');
  assert.equal(v2160.name, '2160p');
  assert.equal(v2160.bandwidth, 12000000);
  assert.equal(v2160.width, 3840);
  assert.equal(v2160.resolution, '3840x2160');
  assert.equal(v2160.audioGroup, 'aud');

  const v1080 = meta.variants[1];
  assert.equal(v1080.url, 'https://cdn.example.test/hls/video/1080p/index.m3u8');
  assert.equal(v1080.name, '1080p');
  assert.equal(v1080.bandwidth, 5000000);
  assert.equal(v1080.codecs, 'avc1.640028,mp4a.40.2');
  assert.equal(v1080.frameRate, 29.97);
  assert.equal(v1080.audioGroup, 'aud');

  assert.equal(meta.variants[2].url, 'https://cdn.example.test/hls/video/720/index.m3u8');
  assert.equal(meta.variants[2].height, 720);
  assert.equal(meta.variants[3].height, 360);
  assert.equal(meta.variants[3].codecs, 'avc1.42e00a,mp4a.40.2');
});

test('parseM3u8: master — аудиодорожки (только TYPE=AUDIO с URI)', () => {
  const meta = MG.parseM3u8(MASTER, MASTER_URL);
  assert.equal(meta.audio.length, 2); // «Muxed» без URI и субтитры не попадают
  assert.deepEqual(meta.audio[0], {
    url: 'https://cdn.example.test/hls/video/audio/ru.m3u8',
    name: 'Русский',
    language: 'ru',
    isDefault: true,
    group: 'aud'
  });
  assert.equal(meta.audio[1].url, 'https://cdn.example.test/abs/en.m3u8');
  assert.equal(meta.audio[1].language, 'en');
  assert.equal(meta.audio[1].isDefault, false);
  assert.equal(meta.hasAudioOnly, true);
});

test('parseM3u8: варианты без высоты — имя «поток» и в конец списка', () => {
  const text = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"
audio/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360
low/index.m3u8
`;
  const meta = MG.parseM3u8(text, MASTER_URL);
  assert.equal(meta.variants.length, 2);
  assert.equal(meta.variants[0].height, 360);
  assert.equal(meta.variants[0].name, '360p');
  assert.equal(meta.variants[1].height, 0);
  assert.equal(meta.variants[1].name, 'поток');
  assert.equal(meta.variants[1].url, 'https://cdn.example.test/hls/video/audio/index.m3u8');
  assert.equal(meta.hasAudioOnly, true);
  assert.deepEqual(meta.audio, []);
});

test('parseM3u8: одинаковые высоты — по битрейту', () => {
  const text = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720
a.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720
b.m3u8
`;
  const meta = MG.parseM3u8(text, MASTER_URL);
  assert.deepEqual(meta.variants.map((v) => v.url), [
    'https://cdn.example.test/hls/video/b.m3u8',
    'https://cdn.example.test/hls/video/a.m3u8'
  ]);
  assert.equal(meta.hasAudioOnly, false);
});

// ── parseM3u8: media ───────────────────────────────────────────────────────

test('parseM3u8: media — MAP, KEY, BYTERANGE, EXTINF, MEDIA-SEQUENCE', () => {
  const meta = MG.parseM3u8(MEDIA, MEDIA_URL);
  assert.equal(meta.type, 'media');
  assert.equal(meta.targetDuration, 10);
  assert.equal(meta.mediaSequence, 5);
  assert.equal(meta.initUrl, 'https://cdn.example.test/hls/video/1080/init.mp4');
  assert.equal(meta.encrypted, true);
  assert.equal(meta.encryptionMethod, 'AES-128');
  assert.equal(meta.segments.length, 5);
  assert.equal(meta.duration, 29.018);

  const s0 = meta.segments[0];
  assert.equal(s0.url, 'https://cdn.example.test/hls/video/1080/seg0.m4s');
  assert.equal(s0.duration, 9.009);
  assert.equal(s0.sequence, 5);
  assert.deepEqual(s0.key, {
    method: 'AES-128',
    uri: 'https://cdn.example.test/hls/video/1080/key.bin',
    iv: '0000000000000000000000000000000a'
  });
  assert.equal(s0.range, undefined);

  const s1 = meta.segments[1];
  assert.equal(s1.sequence, 6);
  assert.equal(s1.key.iv, '0000000000000000000000000000000a');

  // BYTERANGE с явным смещением
  const s2 = meta.segments[2];
  assert.equal(s2.url, 'https://cdn.example.test/hls/video/1080/all.ts');
  assert.deepEqual(s2.range, { offset: 0, length: 1000 });

  // BYTERANGE без смещения — продолжение предыдущего диапазона того же файла
  const s3 = meta.segments[3];
  assert.equal(s3.url, s2.url);
  assert.deepEqual(s3.range, { offset: 1000, length: 500 });

  // METHOD=NONE отключает шифрование для следующих сегментов
  const s4 = meta.segments[4];
  assert.equal(s4.url, 'https://cdn.example.test/hls/video/1080/plain.ts');
  assert.equal(s4.key, null);
  assert.equal(s4.sequence, 9);
});

test('parseM3u8: media — абсолютные и относительные пути, вложенные папки', () => {
  const text = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXTINF:6.0,
../other/seg1.ts
#EXTINF:6.0,
https://cdn2.example.test/abs/seg2.ts
#EXTINF:6.0,
/root/seg3.ts
#EXT-X-ENDLIST
`;
  const meta = MG.parseM3u8(text, MEDIA_URL);
  assert.deepEqual(meta.segments.map((s) => s.url), [
    'https://cdn.example.test/hls/video/other/seg1.ts',
    'https://cdn2.example.test/abs/seg2.ts',
    'https://cdn.example.test/root/seg3.ts'
  ]);
  assert.equal(meta.encrypted, false);
  assert.equal(meta.encryptionMethod, null);
  assert.equal(meta.initUrl, undefined);
});

test('parseM3u8: media — IV по умолчанию берётся из номера сегмента', () => {
  const text = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:258
#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example.test/k.bin"
#EXTINF:6.0,
a.ts
#EXTINF:6.0,
b.ts
`;
  const meta = MG.parseM3u8(text, MEDIA_URL);
  // 258 = 0x102, 259 = 0x103
  assert.equal(meta.segments[0].key.iv, '00000000000000000000000000000102');
  assert.equal(meta.segments[1].key.iv, '00000000000000000000000000000103');
  assert.equal(MG.sequenceIvHex(1), '00000000000000000000000000000001');
  assert.equal(MG.sequenceIvHex(0), '00000000000000000000000000000000');
});

test('parseM3u8: SAMPLE-AES помечается как неподдерживаемое шифрование', () => {
  const text = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key",KEYFORMAT="com.apple.streamingkeydelivery"
#EXTINF:6.0,
a.ts
`;
  const meta = MG.parseM3u8(text, MEDIA_URL);
  assert.equal(meta.encrypted, true);
  assert.equal(meta.encryptionMethod, 'SAMPLE-AES');
  assert.equal(meta.segments[0].key.method, 'SAMPLE-AES');
});

test('parseM3u8: mpSwitches — один EXT-X-MAP это норма, разные URI — смена инициализации', () => {
  const one = MG.parseM3u8(`#EXTM3U
#EXT-X-TARGETDURATION:4
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4.0,
a.m4s
#EXTINF:4.0,
b.m4s
`, MEDIA_URL);
  assert.equal(one.mapSwitches, false);
  assert.equal(one.initUrl, 'https://cdn.example.test/hls/video/1080/init.mp4');

  // тот же MAP повторно — это не смена
  const same = MG.parseM3u8(`#EXTM3U
#EXT-X-TARGETDURATION:4
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4.0,
a.m4s
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4.0,
b.m4s
`, MEDIA_URL);
  assert.equal(same.mapSwitches, false);

  // два разных MAP — склеивать «как есть» нельзя
  const multi = MG.parseM3u8(`#EXTM3U
#EXT-X-TARGETDURATION:4
#EXT-X-MAP:URI="init-a.mp4"
#EXTINF:4.0,
a.m4s
#EXT-X-MAP:URI="init-b.mp4"
#EXTINF:4.0,
b.m4s
`, MEDIA_URL);
  assert.equal(multi.mapSwitches, true);
  assert.equal(multi.initUrl, 'https://cdn.example.test/hls/video/1080/init-a.mp4');
  assert.equal(multi.segments.length, 2);

  // обычный TS-плейлист без MAP — false
  assert.equal(MG.parseM3u8(MEDIA, MEDIA_URL).mapSwitches, false);
});

test('parseM3u8: пустой media-плейлист и мусор', () => {
  const empty = MG.parseM3u8('#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXT-X-ENDLIST\n', MEDIA_URL);
  assert.equal(empty.type, 'media');
  assert.deepEqual(empty.segments, []);
  assert.equal(empty.duration, 0);

  assert.equal(MG.parseM3u8('просто текст', MEDIA_URL), null);
  assert.equal(MG.parseM3u8('', MEDIA_URL), null);
  assert.equal(MG.parseM3u8(null, MEDIA_URL), null);
  assert.equal(MG.parseM3u8('<html><body>404</body></html>', MEDIA_URL), null);
  assert.equal(MG.parseM3u8('#EXTM3U\n#EXT-X-VERSION:3\n', MEDIA_URL), null);
});

test('parseM3u8: BOM и CRLF не мешают', () => {
  const text = '\uFEFF#EXTM3U\r\n#EXT-X-TARGETDURATION:6\r\n#EXTINF:6.0,\r\nseg.ts\r\n#EXT-X-ENDLIST\r\n';
  const meta = MG.parseM3u8(text, MEDIA_URL);
  assert.equal(meta.type, 'media');
  assert.equal(meta.segments.length, 1);
  assert.equal(meta.segments[0].url, 'https://cdn.example.test/hls/video/1080/seg.ts');
});

// ── pickHlsVariant ─────────────────────────────────────────────────────────

test('pickHlsVariant: качество best / число / fallback', () => {
  const meta = MG.parseM3u8(MASTER, MASTER_URL);

  const best = MG.pickHlsVariant(meta, { quality: 'best' });
  assert.equal(best.type, 'video');
  assert.equal(best.height, 2160);
  assert.equal(best.name, '2160p');
  assert.equal(best.url, 'https://cdn.example.test/hls/video/2160/index.m3u8');
  assert.equal(best.bandwidth, 12000000);

  assert.equal(MG.pickHlsVariant(meta, { quality: '1080' }).height, 1080);
  assert.equal(MG.pickHlsVariant(meta, { quality: '720' }).height, 720);
  // 1440 в списке нет → максимальная высота ≤ 1440
  assert.equal(MG.pickHlsVariant(meta, { quality: '1440' }).height, 1080);
  // 480 → максимальная ≤ 480
  assert.equal(MG.pickHlsVariant(meta, { quality: '480' }).height, 360);
  // без параметров — как best
  assert.equal(MG.pickHlsVariant(meta, {}).height, 2160);
  assert.equal(MG.pickHlsVariant(meta).height, 2160);

  // только 2160 и 720: при запросе 1080 берём 720 (максимум ≤ 1080)
  const two = MG.parseM3u8(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=10000000,RESOLUTION=3840x2160
u2160.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720
u720.m3u8
`, MASTER_URL);
  assert.equal(MG.pickHlsVariant(two, { quality: '1080' }).height, 720);
  // нет ничего ≤ 480 → минимальная высота > 480
  assert.equal(MG.pickHlsVariant(two, { quality: '480' }).height, 720);
});

test('pickHlsVariant: варианты без высоты — в конец', () => {
  const text = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=500000,CODECS="mp4a.40.2"
only-audio.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080
v1080.m3u8
`;
  const meta = MG.parseM3u8(text, MASTER_URL);
  assert.equal(MG.pickHlsVariant(meta, { quality: 'best' }).height, 1080);
  assert.equal(MG.pickHlsVariant(meta, { quality: '720' }).url, 'https://cdn.example.test/hls/video/v1080.m3u8');

  const onlyUnknown = MG.parseM3u8('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\nodd.m3u8\n', MASTER_URL);
  const picked = MG.pickHlsVariant(onlyUnknown, { quality: '720' });
  assert.equal(picked.url, 'https://cdn.example.test/hls/video/odd.m3u8');
  assert.equal(picked.height, null);
});

test('pickHlsVariant: audioOnly с аудиодорожками — возвращает дорожку (type:audio)', () => {
  const meta = MG.parseM3u8(MASTER, MASTER_URL);
  const track = MG.pickHlsVariant(meta, { quality: 'best', audioOnly: true });
  assert.equal(track.type, 'audio');
  assert.equal(track.url, 'https://cdn.example.test/hls/video/audio/ru.m3u8');
  assert.equal(track.name, 'Русский');
  assert.equal(track.language, 'ru');

  // дорожка без DEFAULT — берём первую
  const noDefault = MG.parseM3u8(`#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="One",LANGUAGE="de",URI="one.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Two",LANGUAGE="fr",URI="two.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=1000000,AUDIO="a"
v.m3u8
`, MASTER_URL);
  assert.equal(MG.pickHlsVariant(noDefault, { audioOnly: true }).url, 'https://cdn.example.test/hls/video/one.m3u8');
  assert.equal(MG.pickHlsVariant(noDefault, { audioOnly: true }).type, 'audio');
});

test('pickHlsVariant: audioOnly без аудиодорожек — НЕ видео под видом аудио, а обычный видео-вариант', () => {
  const noAudio = MG.parseM3u8(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080
big.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=426x240
small.m3u8
`, MASTER_URL);
  const pick = MG.pickHlsVariant(noAudio, { quality: 'best', audioOnly: true });
  assert.equal(pick.type, 'video');
  assert.equal(pick.url, 'https://cdn.example.test/hls/video/big.m3u8');
  assert.equal(pick.height, 1080);

  // качество по-прежнему учитывается
  const q720 = MG.pickHlsVariant(noAudio, { quality: '720', audioOnly: true });
  assert.equal(q720.type, 'video');
  assert.equal(q720.height, 240, 'ничего ≤ 720 нет выше 240 → минимальная из доступных');

  // а если запросить 480 — берётся максимальная ≤ 480 (240), но если есть только 1080/2160 — минимальная > Q
  const hd = MG.parseM3u8(`#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160
u2160.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080
u1080.m3u8
`, MASTER_URL);
  const pickHd = MG.pickHlsVariant(hd, { quality: '480', audioOnly: true });
  assert.equal(pickHd.type, 'video');
  assert.equal(pickHd.height, 1080);

  // master без аудиодорожек и без вариантов → null
  assert.equal(MG.pickHlsVariant({ type: 'master', variants: [], audio: [] }, { audioOnly: true }), null);
});

test('pickHlsVariant: для media-плейлиста и мусора возвращает null', () => {
  const media = MG.parseM3u8(MEDIA, MEDIA_URL);
  assert.equal(MG.pickHlsVariant(media, { quality: 'best' }), null);
  assert.equal(MG.pickHlsVariant(null, { quality: 'best' }), null);
  assert.equal(MG.pickHlsVariant({ type: 'master', variants: [], audio: [] }, { quality: 'best' }), null);
});

// ── hlsOutputExt / concatChunks / AES-128 ──────────────────────────────────

test('hlsOutputExt: mp4, m4a, ts, aac', () => {
  const seg = (name) => ({ url: 'https://cdn.example.test/s/' + name, duration: 4 });
  const meta = (over) => Object.assign({ type: 'media', segments: [seg('a.ts'), seg('b.ts')] }, over);

  // initUrl → mp4; для аудио-потока fMP4 → m4a
  assert.equal(MG.hlsOutputExt(meta({ initUrl: 'https://cdn.example.test/s/init.mp4' })), 'mp4');
  assert.equal(MG.hlsOutputExt(meta({ initUrl: 'https://cdn.example.test/s/init.mp4' }), { audioOnly: true }), 'm4a');
  // ts
  assert.equal(MG.hlsOutputExt(meta({})), 'ts');
  assert.equal(MG.hlsOutputExt(meta({ segments: [seg('a.ts'), seg('b.mp4')] })), 'ts');
  assert.equal(MG.hlsOutputExt(meta({}), { audioOnly: true }), 'ts');
  // aac
  assert.equal(MG.hlsOutputExt(meta({ segments: [seg('a.aac'), seg('b.aac')] })), 'aac');
  assert.equal(MG.hlsOutputExt(meta({ segments: [seg('a.aac'), seg('b.aac')] }), { audioOnly: true }), 'aac');
  // fMP4 без init в метаданных (init не указан) — по расширению сегментов
  assert.equal(MG.hlsOutputExt(meta({ segments: [seg('a.m4s'), seg('b.m4s')] })), 'mp4');
  assert.equal(MG.hlsOutputExt(meta({ segments: [seg('a.m4s'), seg('b.m4s')] }), { audioOnly: true }), 'm4a');
  // неизвестные расширения
  assert.equal(MG.hlsOutputExt(meta({ segments: [seg('seg1'), seg('seg2')] })), 'mp4');
  // пустой список сегментов
  assert.equal(MG.hlsOutputExt(meta({ segments: [] })), 'mp4');
  assert.equal(MG.hlsOutputExt(meta({ segments: [] }), { audioOnly: true }), 'm4a');
  assert.equal(MG.hlsOutputExt(null), 'mp4');
});

test('hlsOutputExt: подсказка по первым байтам (sniff) для сегментов без расширения', () => {
  const noExt = { type: 'media', segments: [{ url: 'https://cdn.example.test/s/seg1', duration: 4 }, { url: 'https://cdn.example.test/s/seg2', duration: 4 }] };
  // без подсказки — как раньше mp4/m4a
  assert.equal(MG.hlsOutputExt(noExt), 'mp4');
  assert.equal(MG.hlsOutputExt(noExt, { audioOnly: true }), 'm4a');
  // первые байты — TS
  assert.equal(MG.hlsOutputExt(noExt, { sniff: 'ts' }), 'ts');
  assert.equal(MG.hlsOutputExt(noExt, { sniff: 'ts', audioOnly: true }), 'ts');
  // первые байты — fMP4
  assert.equal(MG.hlsOutputExt(noExt, { sniff: 'mp4' }), 'mp4');
  assert.equal(MG.hlsOutputExt(noExt, { sniff: 'mp4', audioOnly: true }), 'm4a');
  // мусорная подсказка игнорируется
  assert.equal(MG.hlsOutputExt(noExt, { sniff: 'webm' }), 'mp4');
  // явное расширение важнее подсказки
  const explicit = { type: 'media', segments: [{ url: 'https://cdn.example.test/s/a.aac', duration: 4 }] };
  assert.equal(MG.hlsOutputExt(explicit, { sniff: 'ts' }), 'aac');
});

test('decryptAes128Cbc: расшифровка HLS-сегмента без PKCS#7-паддинга', async () => {
  const key = crypto.randomBytes(16);
  const iv = crypto.randomBytes(16);
  const plain = crypto.randomBytes(16 * 7); // 112 байт, не кратно с паддингом

  const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
  cipher.setAutoPadding(false);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);

  const cryptoKey = await MG.importAesKey(new Uint8Array(key));
  const dec = await MG.decryptAes128Cbc(cryptoKey, new Uint8Array(iv), new Uint8Array(enc));
  assert.deepEqual(Buffer.from(dec), plain);
});

test('decryptAes128Cbc: данные, случайно похожие на PKCS#7, не теряют хвост', async () => {
  const key = crypto.randomBytes(16);
  const iv = crypto.randomBytes(16);
  // последний байт 0x01 — «наивный» decrypt срезал бы его как паддинг
  const plain = Buffer.alloc(32, 0x41);
  plain[31] = 0x01;

  const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
  cipher.setAutoPadding(false);
  const enc = Buffer.concat([cipher.update(plain), cipher.final()]);

  const cryptoKey = await MG.importAesKey(new Uint8Array(key));
  const dec = await MG.decryptAes128Cbc(cryptoKey, new Uint8Array(iv), new Uint8Array(enc));
  assert.equal(dec.length, 32);
  assert.deepEqual(Buffer.from(dec), plain);
});

test('decryptAes128Cbc: длина не кратна 16 — ошибка encrypted', async () => {
  const key = await MG.importAesKey(new Uint8Array(crypto.randomBytes(16)));
  await assert.rejects(
    () => MG.decryptAes128Cbc(key, new Uint8Array(16), new Uint8Array(17)),
    /encrypted/
  );
  await assert.rejects(() => MG.importAesKey(new Uint8Array(5)), /ключ/);
});

test('hexToBytes', () => {
  assert.deepEqual(Array.from(MG.hexToBytes('0001020a0b0c0d0e0f101112131415ff')), [0, 1, 2, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 255]);
  assert.equal(MG.hexToBytes('zz'), null);
  assert.equal(MG.hexToBytes(null), null);
  assert.equal(MG.hexToBytes('0x0a').length, 1);
});
