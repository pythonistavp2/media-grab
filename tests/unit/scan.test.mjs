import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { MG, JSDOM, ROOT } from './_load.mjs';

const PAGE_URL = 'https://example.test/page/index.html';
const PAGE_HTML = readFileSync(path.join(ROOT, 'tests', 'fixtures', 'page.html'), 'utf8');

function makeDom(html, url) {
  const dom = new JSDOM(html || PAGE_HTML, { url: url || PAGE_URL });
  return dom;
}

function scan(opts, dom) {
  return MG.scanDocument((dom || makeDom()).window.document, opts);
}

const byUrl = (items, url) => items.find((it) => it.url === url);

test('scanDocument: видео с source и постером', () => {
  const items = scan({ minImageSize: 120 });

  const v720 = byUrl(items, 'https://example.test/page/media/clip_720.mp4');
  assert.ok(v720, 'первый source найден');
  assert.equal(v720.kind, 'video');
  assert.equal(v720.mime, 'video/mp4');
  assert.equal(v720.quality, '720p');
  assert.equal(v720.height, 720);
  assert.equal(v720.width, 1280);
  assert.equal(v720.fromElement, true);
  assert.equal(v720.frameUrl, PAGE_URL);

  const v1080 = byUrl(items, 'https://example.test/page/media/clip_1080.webm');
  assert.ok(v1080);
  assert.equal(v1080.kind, 'video');
  assert.equal(v1080.mime, 'video/webm');
  assert.equal(v1080.quality, '1080p');
  assert.equal(v1080.height, 1080);
  assert.equal(v1080.width, 1920);
  assert.equal(v1080.name, 'Клип');

  const poster = byUrl(items, 'https://example.test/img/poster.jpg');
  assert.ok(poster, 'постер — отдельная картинка');
  assert.equal(poster.kind, 'image');
  assert.equal(poster.fromElement, true);
});

test('scanDocument: аудио (src и source)', () => {
  const items = scan({ minImageSize: 120 });
  const a1 = byUrl(items, 'https://example.test/media/song.mp3');
  assert.ok(a1);
  assert.equal(a1.kind, 'audio');
  assert.equal(a1.fromElement, true);

  const a2 = byUrl(items, 'https://example.test/media/voice_opus.opus');
  assert.ok(a2);
  assert.equal(a2.kind, 'audio');
  assert.equal(a2.mime, 'audio/ogg');
});

test('scanDocument: blob: у video помечается isBlob', () => {
  const items = scan({ minImageSize: 120 });
  const blob1 = byUrl(items, 'blob:https://example.test/11111111-2222-3333-4444-555555555555');
  assert.ok(blob1);
  assert.equal(blob1.kind, 'video');
  assert.equal(blob1.isBlob, true);
  const blob2 = byUrl(items, 'blob:https://example.test/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  assert.ok(blob2);
  assert.equal(blob2.isBlob, true);
});

test('scanDocument: video с srcObject (MediaSource) не попадает в список', () => {
  const dom = makeDom();
  const v3 = dom.window.document.getElementById('v3');
  Object.defineProperty(v3, 'srcObject', { value: {}, configurable: true });

  const items = scan({ minImageSize: 120 }, dom);
  assert.equal(byUrl(items, 'blob:https://example.test/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'), undefined);
  // остальные blob не задеты
  assert.ok(byUrl(items, 'blob:https://example.test/11111111-2222-3333-4444-555555555555'));
});

test('scanDocument: img — src, лучший из srcset, размеры, alt', () => {
  const items = scan({ minImageSize: 120 });
  const best = byUrl(items, 'https://example.test/img/photo-960.jpg');
  assert.ok(best, 'выбран лучший кандидат из srcset');
  assert.equal(best.kind, 'image');
  assert.equal(best.width, 960);
  assert.equal(best.height, 640);
  assert.equal(best.name, 'Фото');
  assert.equal(best.fromElement, true);

  // исходный src тоже в списке (дедуп по URL)
  assert.ok(byUrl(items, 'https://example.test/img/photo-480.jpg'));
});

test('scanDocument: фильтр мелких картинок и gif-исключение', () => {
  const items = scan({ minImageSize: 120 });
  assert.equal(byUrl(items, 'https://example.test/img/icon-16.png'), undefined, 'иконка 16×16 скрыта');
  assert.equal(byUrl(items, 'https://example.test/img/pixel.gif'), undefined, 'гифка 1×1 скрыта');
  const gif = byUrl(items, 'https://example.test/img/anim.gif');
  assert.ok(gif, 'гифка 80×80 остаётся');
  assert.equal(gif.kind, 'image');

  // при minImageSize=64 иконка 16×16 всё равно скрыта, а порог 1 — видно всё
  assert.equal(byUrl(scan({ minImageSize: 1 }), 'https://example.test/img/pixel.gif') !== undefined, true);
});

test('scanDocument: ленивые картинки (data-src) и картинки без расширения', () => {
  const items = scan({ minImageSize: 120 });
  const lazy = byUrl(items, 'https://example.test/img/lazy-800.jpg');
  assert.ok(lazy);
  assert.equal(lazy.kind, 'image');
  assert.equal(lazy.width, 800);
  assert.equal(lazy.height, 600);

  const noExt = byUrl(items, 'https://example.test/api/photo?id=42');
  assert.ok(noExt);
  assert.equal(noExt.kind, 'image');

  assert.equal(byUrl(items, 'data:image/png;base64,iVBORw0KGgo='), undefined, 'data:-картинки игнорируются');
});

test('scanDocument: picture > source и img внутри picture', () => {
  const items = scan({ minImageSize: 120 });
  const webp = byUrl(items, 'https://example.test/img/hero-1600.webp');
  assert.ok(webp, 'лучший кандидат из srcset у source');
  assert.equal(webp.kind, 'image');
  assert.ok(byUrl(items, 'https://example.test/img/hero-alt.jpg'), 'source с src');
  const fallback = byUrl(items, 'https://example.test/img/hero-fallback.jpg');
  assert.ok(fallback);
  assert.equal(fallback.width, 1600);
  assert.equal(fallback.height, 900);
});

test('scanDocument: ссылки a[href] на прямые медиа-файлы', () => {
  const items = scan({ minImageSize: 120 });

  const mp3 = byUrl(items, 'https://example.test/downloads/track.mp3');
  assert.ok(mp3);
  assert.equal(mp3.kind, 'audio');
  assert.equal(mp3.name, 'Мой трек');

  const m3u8 = byUrl(items, 'https://example.test/page/streams/live.m3u8');
  assert.ok(m3u8);
  assert.equal(m3u8.kind, 'hls');

  const mp4 = byUrl(items, 'https://example.test/files/movie.mp4');
  assert.ok(mp4);
  assert.equal(mp4.kind, 'video');

  assert.equal(byUrl(items, 'https://example.test/docs/readme.pdf'), undefined);
  assert.equal(byUrl(items, 'https://example.test/page/other.html'), undefined);
});

test('scanDocument: CSS-фон из style-атрибута (только картинки, только http)', () => {
  const items = scan({ minImageSize: 120 });
  const banner = byUrl(items, 'https://example.test/img/banner.jpg');
  assert.ok(banner);
  assert.equal(banner.kind, 'image');
  const bg2 = byUrl(items, 'https://example.test/img/bg2.png');
  assert.ok(bg2, 'background: url(...) в сокращённой записи');
  assert.equal(byUrl(items, 'https://example.test/img/sprite.svg'), undefined, 'svg-фон не картинка');
});

test('scanDocument: CSS-фон из таблицы стилей (getComputedStyle)', () => {
  const items = scan({ minImageSize: 120 });
  const hero = byUrl(items, 'https://example.test/img/hero.jpg');
  assert.ok(hero, 'фон .hero из <style> найден через getComputedStyle');
  assert.equal(hero.kind, 'image');
});

test('scanDocument: дедупликация по URL', () => {
  const items = scan({ minImageSize: 120 });
  const urls = items.map((i) => i.url);
  assert.equal(new Set(urls).size, urls.length);
  // poster.jpg встречается один раз, хотя мог бы попасть и как обычная картинка
  assert.equal(items.filter((i) => i.url === 'https://example.test/img/poster.jpg').length, 1);
});

test('scanDocument: лимит 400 элементов', () => {
  let html = '<html><body>';
  for (let i = 0; i < 450; i++) {
    html += `<img src="/img/p${i}.jpg" width="400" height="300">`;
  }
  html += '</body></html>';
  const items = scan({ minImageSize: 120 }, makeDom(html));
  assert.equal(items.length, 400);
});

test('scanDocument: лимит 150 CSS-фонов', () => {
  let html = '<html><body>';
  for (let i = 0; i < 200; i++) {
    html += `<div style="background-image: url('/img/bg${i}.jpg')"></div>`;
  }
  html += '</body></html>';
  const items = scan({ minImageSize: 120 }, makeDom(html));
  assert.equal(items.length, 150);
});

test('scanDocument: пустой документ и мусор на входе', () => {
  assert.deepEqual(MG.scanDocument(null, {}), []);
  assert.deepEqual(MG.scanDocument(undefined), []);
  assert.deepEqual(MG.scanDocument({}), []);
  const empty = makeDom('<html><body><p>просто текст</p></body></html>');
  assert.deepEqual(scan({ minImageSize: 120 }, empty), []);
});

test('scanDocument: битые ссылки и относительные пути не роняют скан', () => {
  const html = `<html><body>
    <img src="http://[::1" width="400" height="300">
    <img src="" width="400" height="300">
    <a href="javascript:void(0)">x</a>
    <a href="mailto:a@b.c">mail</a>
    <video src=""></video>
    <video><source src=""></video>
    <div style="background-image: url('data:image/png;base64,AAAA')"></div>
    <div style="background-image: url()"></div>
    <img srcset=" , , " width="400" height="300">
  </body></html>`;
  const items = scan({ minImageSize: 120 }, makeDom(html));
  assert.ok(Array.isArray(items));
  assert.equal(items.some((i) => /^(javascript|mailto|data):/i.test(i.url)), false);
});

test('scanDocument: результат совместим с mergeItems и autoPick', () => {
  const domItems = scan({ minImageSize: 120 });
  const merged = MG.mergeItems(domItems, [], MG.DEFAULTS);
  assert.ok(merged.length > 0);
  assert.ok(merged.every((i) => i.id && i.kind && i.url));
  // у DOM-элементов source = 'dom'
  assert.ok(merged.every((i) => i.source === 'dom'));

  const counts = { video: 0, audio: 0, image: 0, hls: 0 };
  for (const it of merged) counts[it.kind]++;
  assert.ok(counts.video >= 3, 'видео: 2 source + ссылка movie.mp4');
  assert.ok(counts.audio >= 3, 'аудио: song.mp3, voice_opus.opus, track.mp3');
  assert.equal(counts.hls, 1);
  assert.ok(counts.image >= 8);

  const best = MG.autoPick(merged, MG.DEFAULTS);
  assert.ok(best && best.item && best.why); // musicFirst=true → аудио
  assert.equal(best.item.kind, 'audio');
});
