# ТЗ: расширение «Media Grab» для Firefox (v1.0.0)

> Спецификация для реализации. Автор проекта — pythonistavp2 (каналы: «Расширение для браузеров» — t.me/Extensionq).
> Референс по стилю кода и оформлению — Blur Shield (Firefox, чистый JS, без сборщиков, без сбора данных).

## 1. Цель

Расширение для Firefox (Manifest V3), которое находит медиа на открытой странице (видео, музыка/аудио, картинки, HLS-потоки) и скачивает выбранное — с выбором качества, автовыбором лучшего варианта и настройками. Интерфейс — тёмный, аккуратный, с неоново-зелёным акцентом (`#39FF14`).

Всё работает **локально**: никакой телеметрии, аккаунтов, сторонних серверов. Единственные сетевые запросы — к тем же URL медиа, которые пользователь открыл/скачивает (запрос размера, разбор плейлиста, загрузка сегментов потока).

## 2. Честные границы (обязательно отразить в UI/README)

- Скачиваются **прямые файлы** (mp4, webm, mov, m4v, ogv, mkv; mp3, m4a, aac, ogg, opus, wav, flac; jpg/png/webp/gif/avif/bmp) и **незашифрованные HLS-потоки** (m3u8 → сегменты склеиваются в один файл).
- `blob:`-ссылки: если это обычный Blob — скачиваем через `<a download>` в контексте страницы; если это MSE/MediaSource-поток — скачать нельзя (показываем понятное сообщение).
- **Не поддерживается:** DRM (Widevine/PlayReady, Netflix и т. п.), SAMPLE-AES, DASH (`.mpd`), раздельные аудио+видео дорожки DASH, конвертация форматов (ffmpeg в браузере нет), потоки, где сервер отдаёт контент только по авторизации/подписи, недоступной из расширения.
- HLS с `#EXT-X-KEY:METHOD=AES-128` — расшифровываем через WebCrypto (если сегменты — полные AES-CBC блоки); `SAMPLE-AES` и прочее — отказ с сообщением.
- Ограничение памяти: сегменты HLS склеиваются в памяти. Для потоков больше ~500 МБ предупреждать в README.
- Не позиционировать как «качает всё с любого сайта»: формулировка — «видео, музыка и картинки, которые страница отдаёт напрямую».

## 3. Структура репозитория

Каталог проекта — корень репозитория `media-grab`.

```
media-grab/
├─ manifest.json
├─ background.js                 # event page (MV3, classic scripts, без сборки)
├─ lib/shared.js                 # MG namespace: чистые функции + DEFAULTS + протокол
├─ content/media-scanner.js      # сканер страницы (document_idle, all_frames)
├─ popup/popup.html, popup.css, popup.js
├─ options/options.html, options.css, options.js
├─ icons/icon.svg, icon-48.png, icon-96.png, icon-128.png
├─ tools/make-png-icons.py       # генерация PNG из палитры (только stdlib: zlib, struct)
├─ tests/unit/*.test.mjs         # node --test (+jsdom), без зависимостей в проекте
├─ tests/e2e/                    # опционально: selenium-сценарий (см. §12)
├─ store/amo-listing.md, store/PUBLISHING.md, store/screenshot-*.png (позже)
├─ .github/workflows/release.yml
├─ README.md, LICENSE (MIT), .gitignore
```

Никаких внешних библиотек в рантайме расширения. Никакого `eval`, `innerHTML` с внешними данными (только `textContent` / DOM API).

## 4. Манифест (точные значения)

```json
{
  "manifest_version": 3,
  "name": "Media Grab — видео, музыка и картинки",
  "short_name": "Media Grab",
  "version": "1.0.0",
  "description": "Скачивание видео, музыки и картинок со страницы: выбор качества, автовыбор лучшего, HLS-потоки. Всё локально.",
  "icons": { "48": "icons/icon.svg", "96": "icons/icon.svg", "128": "icons/icon.svg" },
  "browser_specific_settings": {
    "gecko": {
      "id": "media-grab@pythonistavp2",
      "strict_min_version": "142.0",
      "data_collection_permissions": { "required": ["none"] }
    }
  },
  "permissions": ["downloads", "storage", "tabs", "webRequest", "notifications"],
  "host_permissions": ["<all_urls>"],
  "background": { "scripts": ["lib/shared.js", "background.js"] },
  "action": { "default_title": "Media Grab", "default_popup": "popup/popup.html", "default_area": "navbar", "default_icon": { "48": "icons/icon.svg", "96": "icons/icon.svg" } },
  "options_ui": { "page": "options/options.html", "open_in_tab": true },
  "content_scripts": [{ "matches": ["<all_urls>"], "js": ["lib/shared.js", "content/media-scanner.js"], "run_at": "document_idle", "all_frames": true }]
}
```
- `background.scripts` — классические скрипты (не `type: module`), порядок: shared → background.
- Значки в манифесте — SVG (Firefox поддерживает); PNG-файлы в `icons/` — для уведомлений, README и AMO-листинга.
- `content_security_policy` не переопределять (дефолт MV3). Инлайновых `<script>` и `onclick=` в HTML нет — только `addEventListener` из внешних js.

## 5. `lib/shared.js` — контракт (namespace `globalThis.MG`)

Файл подключается и в background, и в content script, и в `popup.html`/`options.html` (через `<script src="../lib/shared.js"></script>`), и в Node-тестах (`await import(...)` не нужен: тесты читают файл и выполняют в `vm`/jsdom; поэтому в конце файла — `if (typeof module !== 'undefined') module.exports = MG;`, и никаких обращений к `browser`/`window` на верхнем уровне).

### 5.1. `MG.DEFAULTS` (настройки, хранятся в `storage.local` под ключом `settings`)

| ключ | тип | default | смысл |
|---|---|---|---|
| `folder` | string | `"Media Grab"` | подпапка в «Загрузках» (пустая строка — корень «Загрузок») |
| `askWhereToSave` | bool | `false` | показывать диалог «Сохранить как» |
| `autoBest` | bool | `true` | включён автовыбор лучшего качества (кнопка «Скачать лучшее») |
| `preferredQuality` | `'best'\|'2160'\|'1440'\|'1080'\|'720'\|'480'\|'360'` | `'best'` | предпочитаемое качество видео/потока |
| `musicFirst` | bool | `true` | «музыка в приоритете»: если на странице есть аудио, «Скачать лучшее» берёт аудио |
| `preferredAudioFormat` | `'any'\|'mp3'\|'m4a'\|'ogg'\|'opus'\|'wav'\|'flac'` | `'any'` | приоритетный формат аудио (без конвертации) |
| `showImages` | bool | `true` | показывать картинки |
| `minImageSize` | number | `120` | мин. сторона картинки, px (меньше — скрывать: иконки/пиксели) |
| `showNetwork` | bool | `true` | показывать медиа, перехваченные из сетевых запросов |
| `notifications` | bool | `true` | уведомление о готовности/ошибке загрузки |
| `filenameTemplate` | string | `"{name}_{quality}"` | шаблон имени файла; токены `{name}`, `{quality}`, `{domain}`, `{date}` |

`MG.normalizeSettings(raw)` → объект со ВСЕМИ ключами, невалидные значения заменяются дефолтными (тип/диапазон), лишние ключи отбрасываются.

### 5.2. Классификация URL

`MG.classifyUrl(url)` → `{ kind: 'video'|'audio'|'image'|'hls', ext: string }` или `null`.
- Смотреть расширение пути без query/hash, в нижнем регистре:
  - video: `mp4 webm mov m4v ogv mkv avi flv 3gp`
  - audio: `mp3 m4a aac ogg oga opus wav flac weba`
  - image: `jpg jpeg png webp gif avif bmp` (svg исключить)
  - hls: `m3u8`
- Возвращать `null` для: `blob:`, `data:`, `javascript:`, `about:`, `moz-extension:`, пустых; сегментов (`ts`, `m4s`), субтитров (`vtt`, `srt`).
- `MG.mimeToKind(mime)` → `'video'|'audio'|'image'|'hls'|null` (video/*, audio/*, image/* (svg → null), `application/vnd.apple.mpegurl`, `application/x-mpegurl`, `application/dash+xml` → null).

### 5.3. Определение качества

`MG.guessQuality(text)` → `'2160p'|'1440p'|'1080p'|'720p'|'480p'|'360p'|'240p'|null` по подстрокам `2160p|4k|uhd`, `1440p|2k`, `1080p|fhd|fullhd`, `720p|hd`, `480p`, `360p`, `240p` и по числу перед `p`; регистр не важен; числа перед «p» вне диапазона 144–4320 игнорировать.
`MG.guessQualityFromUrl(url)` — то же по пути и query (`1080`, `_720.`, `1080p`, `res=1080`).
`MG.qualityHeight(label)` → число или `null` (`'1080p' → 1080`).

### 5.4. srcset / имя файла / размер

- `MG.parseSrcset(srcset)` → `[{url, w, d}]` (корректно разбирать запятые внутри URL, дескрипторы `w`/`x`); `MG.pickSrcset(srcset)` → URL с наибольшим `w` (при равенстве — `d`, потом последний).
- `MG.sanitizeFilename(name, maxLen=150)` → безопасное имя: убрать управляющие символы и `<>:"/\|?*`, схлопнуть пробелы, обрезать, убрать точки/пробелы в конце, заменить зарезервированные Windows-имена (`CON`, `PRN`, `AUX`, `NUL`, `COM1..9`, `LPT1..9`) на `_name`.
- `MG.buildFilename({ name, domain, quality, ext, template, date })` → имя файла с расширением (пустое `{quality}` и лишние разделители `_`/пробелы убрать; расширение добавить, если его нет; итог прогнать через `sanitizeFilename`).
- `MG.humanSize(bytes)` → `"42.1 МБ"`, `"1.2 ГБ"`, `"850 КБ"`, `null`/`undefined` → `null`.
- `MG.guessNameFromUrl(url)` → декодированный последний сегмент пути без расширения (или `null`).
- `MG.extensionFromMime(mime)`: `video/mp4→mp4`, `video/webm→webm`, `audio/mpeg→mp3`, `audio/mp4→m4a`, `audio/ogg→ogg`, `audio/opus→opus`, `audio/wav→wav`, `audio/flac→flac`, `audio/aac→aac`, `image/jpeg→jpg`, `image/png→png`, `image/webp→webp`, `image/gif→gif`, `image/avif→avif`, `video/mp2t→ts`, `application/vnd.apple.mpegurl→m3u8`.

### 5.5. HLS

`MG.parseM3u8(text, baseUrl)` →
- master: `{ type:'master', variants: [{ url, bandwidth, width, height, resolution, name, codecs, audioGroup, frameRate }], audio: [{ url, name, language, isDefault, group }], hasAudioOnly: bool }`
  - `variants` отсортированы по `height` убыв., затем `bandwidth` убыв.; `name` — `"{height}p"` или `resolution` или `"поток"`.
  - `audio`: из `#EXT-X-MEDIA:TYPE=AUDIO`; если у вариантов есть `AUDIO="grp"` — заполнить `audioGroup`.
  - относительные URL разрешать через `new URL(u, baseUrl)`.
- media: `{ type:'media', segments: [{ url, duration, range?: {offset, length} }], initUrl?: string, duration, encrypted: boolean, encryptionMethod: string|null, targetDuration }`
  - поддержать `#EXT-X-MAP:URI=`, `#EXT-X-BYTERANGE` (offset/length), `#EXT-X-KEY` (METHOD, URI, IV), `#EXTINF`.
- `MG.pickHlsVariant(meta, { quality, audioOnly })` → выбрать вариант: `audioOnly` → если есть `audio`-дорожки — вернуть `{ type:'audio', url, name }`, иначе вариант с наименьшим bandwidth; иначе по `quality`: `'best'` → максимальный `height`; число Q → максимальный `height ≤ Q`, если таких нет — минимальный `height > Q`; неизвестные высоты — в конец.

### 5.6. Автовыбор

`MG.autoPick(items, settings)` → `{ item, why }` | `null`.
- Учитывать только `enabled`-виды: `video`, `audio`, `hls` — всегда; `image` — если `showImages`.
- Если `settings.musicFirst` и есть `audio`:
  1. приоритет `preferredAudioFormat` (расширение URL / mime);
  2. больше `bitrate`/`sizeBytes`; 3. `source === 'dom'` важнее; 4. длиннее URL ни при чём.
- Иначе `video`: `'best'` → max `height`, потом `bitrate`, потом `sizeBytes`, потом `dom`; число Q → см. `pickHlsVariant`-логику (max height ≤ Q, иначе min height > Q; без height — в конец).
- Потом `hls` (по `bitrate`/`height`), потом `audio` (если не взяли), потом `image` (max `width*height`).
- `why` — короткая русская строка для UI: `"аудио · mp3"`, `"1080p · mp4"`, `"поток · 1080p"`, `"картинка · 1920×1080"`.

`MG.mergeItems(domItems, netItems, settings)` → дедупликация по нормализованному URL: DOM-версия приоритетнее (берёт `poster`, `height`, `width`, `fromElement`), но если у сетевой есть `mime`/`sizeBytes` — дописать; фильтр `showImages`/`showNetwork`/`minImageSize`; скрывать `data:`/`blob:`. Сортировка результата: видео → потоки → аудио → картинки, внутри — по качеству/размеру.

### 5.7. Прочее
- `MG.uid()` / `MG.hash(str)` (детерминированный, FNV-1a) — для `item.id`.
- `MG.normalizeUrl(url)` — убрать hash, привести к строке; для дедупликации оставлять query.
- `MG.formatDate(d)` → `ГГГГ-ММ-ДД`.
- `MG.ERRORS` — словарь русских сообщений об ошибках (DRM/шифрование не поддерживается, blob-MSE, сеть, 403/404, пустой плейлист, нет сегментов, память).

## 6. `content/media-scanner.js`

Чистое ядро (тестируемое в jsdom):
`MG.scanDocument(doc, { minImageSize })` → `[{ url, kind, mime?, quality?, height?, width?, poster?, fromElement: true, name?, frameUrl? }]`.

Собирать:
1. `video, audio` — `currentSrc || src` (не `blob:`/`data:`); для `video` — `videoWidth/videoHeight`, `poster` (как отдельная картинка `kind:'image'`, `posterOf` не нужен); дети `<source src type label data-quality data-res data-label data-title data-src>`; `blob:`-ссылки → `{ url, kind, isBlob: true }`.
2. `img` — `currentSrc || src`, `srcset` (через `MG.pickSrcset`), `data-src`, `data-original`, `data-lazy-src`; размеры `naturalWidth/naturalHeight || width/height || attr width/height`; фильтр `minImageSize` (обе стороны < min → пропустить); `gif` не фильтровать по размеру, если сторона ≥ 64.
3. `picture > source` — `srcset`/`src`.
4. `a[href]` с прямым медиа-расширением → как элемент (`<a href="file.mp3">`).
5. CSS-фон: элементы с `style`-атрибутом или вычисленным `background-image: url(...)` — ограничить 150 кандидатами, только `http(s)` и `kind:'image'`, дедуп.
6. `video` c `srcObject` (MediaSource) → не пытаться скачать; ничего не добавлять.
7. Дедуп по URL, лимит 400 элементов, игнор `data:`, `javascript:`, `about:`, `moz-extension:`, `blob:` (кроме пометки `isBlob` для video/audio).

Обвязка (только если `typeof browser !== 'undefined' && browser.runtime?.id`):
- `MG.sendFrameMedia()` — `browser.runtime.sendMessage({ type:'frame-media', frameUrl: location.href, title: document.title, items })` с дебаунсом 400 мс; ошибки глотать (background мог уснуть/расширение обновляется).
- Триггеры: `run_at: document_idle` (первый скан), `load`, `DOMContentLoaded`, `visibilitychange` (visible), `play`/`loadstart`/`loadedmetadata` в capture-фазе на `document`, `MutationObserver` (childList+attributes `src`/`srcset`, дебаунс 1000 мс, отключать после 5000 срабатываний).
- `browser.runtime.onMessage`:
  - `{ type:'scan' }` → немедленный скан + `sendFrameMedia()`, ответ `{ ok: true, count }`.
  - `{ type:'download-blob', url, filename }` → создать `<a href=url download=filename rel="noopener">`, `click()`, удалить; ответ `{ ok: true }` (исключение → `{ ok:false, error }`). Только для `blob:`-URL.
- Не падать на страницах с закрытым DOM/iframe`about:blank`; молча выходить, если `document.contentType` не `text/html`/`application/xhtml+xml` (кроме PDF — пропустить).

## 7. `background.js` (event page)

Классический скрипт, использует `MG.*`. Всё состояние — в памяти + зеркало в `storage.session` (ключ `tabMedia`), чтобы переживать выгрузку event page.

### 7.1. Сбор медиа
- `browser.webRequest.onBeforeRequest` (filter `{ urls:['<all_urls>'], types:['media','xmlhttprequest','other','object'] }`):
  - main_frame (`type === 'main_frame'`) → сбросить данные вкладки;
  - кандидат: URL с медиа-расширением (по `MG.classifyUrl`), либо `content-type`-кандидат после `onHeadersReceived`; складывать `{ url, kind, mime, quality: MG.guessQualityFromUrl(url), sizeBytes: content-length, source:'network' }` в `tabMedia[tabId].net`; пометка «неподтверждённый» (`pending:true`), если расширение не медиа.
- `browser.webRequest.onHeadersReceived` (тот же filter) — подтверждение: `mime = MG.mimeToKind(headers['content-type'])`; если mime → `kind = mime`, `pending=false`; `content-disposition: attachment; filename=...` → `name`; если `content-type` = `text/html|application/json|text/javascript|text/css|font/*` → удалить кандидата. `content-length` → `sizeBytes`.
- Учитывать только `tabId >= 0` (без фоновых/приватных запросов без вкладки).
- `tabs.onRemoved` → удалить вкладку; `tabs.onUpdated` (`status === 'loading'` и сменился URL) → очистить.
- `frame-media` от content script: `tabMedia[tabId].frames[frameUrl] = { items, title }`. В `frames` хранить не больше 16 фреймов; при переполнении — заменять самый старый.
- Бейдж: `action.setBadgeText({ tabId, text: String(count) })` (пусто при 0), `setBadgeBackgroundColor('#39FF14')`, `setBadgeTextColor('#000000')` (если API есть — обернуть в try).

### 7.2. Протокол сообщений (все через `runtime.sendMessage`)

| type | от → кому | запрос | ответ |
|---|---|---|---|
| `frame-media` | content → bg | `{ frameUrl, title, items }` | `{ ok:true }` |
| `scan` | popup → content (tabs.sendMessage) | `{ type:'scan' }` | `{ ok:true }` (ответ хотя бы от одного фрейма; ошибки «no receiving end» глотать) |
| `get-media` | popup → bg | `{ tabId }` | `{ items, pageUrl, pageTitle, counts:{video,audio,image,hls} }` |
| `stat-url` | popup → bg | `{ url }` | `{ ok, sizeBytes, mime, fileName, error? }` |
| `probe-stream` | popup → bg | `{ url }` | `{ ok, meta, error? }` — `meta` из `MG.parseM3u8` |
| `download-item` | popup → bg | `{ tabId, url, kind, isBlob?, hlsPlaylist?, audioOnly?, quality?, name?, pageTitle?, filename? }` | `{ ok, taskId?, error? }` |
| `get-tasks` | popup → bg | `{ tabId }` | `{ tasks:[{ id, tabId, title, quality, state:'running'\|'done'\|'error', percent, loaded, total, error?, filename? }] }` |
| `download-blob` | bg → content (tabs.sendMessage с `frameId`) | `{ type:'download-blob', url, filename }` | `{ ok, error? }` |

- Ответы всегда объектом, не `undefined`. Неизвестный `type` → `{ ok:false, error:'unknown-message' }`.
- `sendResponse` асинхронный: `return true` из листенера.

### 7.3. Скачивание

**Прямой файл** (`download-item` без `hlsPlaylist`/`isBlob`):
```
browser.downloads.download({
  url, filename: buildPath(settings, filename),
  conflictAction: 'uniquify', saveAs: settings.askWhereToSave
})
```
Имя: `filename` из запроса или `MG.buildFilename({ name: item.name || MG.guessNameFromUrl(url) || 'media', domain: hostname, quality: item.quality, ext: extFromUrlOrMime, template: settings.filenameTemplate })`.
`buildPath` = `settings.folder ? settings.folder + '/' + name : name` (папку очистить от `..`, `/` в начале, `:` и управляющих символов).
`downloads.onChanged` → при `state.error` или `state.complete` показывать уведомление (если `settings.notifications`), для HLS — обновлять задачу.

**HLS-поток** (`hlsPlaylist` = URL выбранного варианта, либо `probe-stream` → `pickHlsVariant`):
1. Задача `{ id, tabId, title, quality, state:'running', percent:0, loaded:0, total:estimatedTotal }` в `tasks`.
2. `fetch(playlistUrl, { credentials:'include', cache:'no-store' })` → `MG.parseM3u8`. Если `type === 'master'` — `pickHlsVariant` (если `audioOnly` — аудиодорожка, иначе по `preferredQuality`), снова `parseM3u8`.
3. Если `encrypted` и `encryptionMethod !== 'AES-128'` → ошибка `MG.ERRORS.drm`. AES-128 — поддержать: ключ по `#EXT-X-KEY:URI`, IV из `IV=` или из Media Sequence Number; `crypto.subtle.decrypt('AES-CBC', key, data)` (PKCS#7 padding в WebCrypto не убирается! Для TS-сегментов AES-128-CBC шифруется без padding — длина кратна 16, поэтому `decrypt` вернёт данные как есть). Если сегмент не кратен 16 → ошибка `MG.ERRORS.encrypted`.
4. Сегменты: `initUrl` первым (если есть), далее по 3 параллельно (`Promise.all` пачками), ретрай 2 раза с паузой 400 мс, `Range` при `range`, `credentials:'include'`. Прогресс: `loaded` += размер чанка; `total` = `bitrate * duration / 8` (если знаем `bandwidth`), или сумме `content-length` при HEAD-пробе (опционально, не обязательно); `percent = loaded/total` (cap 99) или `segmentsDone/segmentsTotal`.
5. Склейка `Uint8Array[]` → `Blob` → `URL.createObjectURL`.
   - Расширение результата: `initUrl` → `mp4`; сегменты `.aac` → `aac`; сегменты `.ts` → `ts`; иначе `mp4`. Для аудио-потока (audio-only вариант, fMP4) → `m4a`; для TS — `ts` (в README: открывать в VLC/mpv).
   - Имя: `MG.buildFilename({ name: pageTitle || MG.guessNameFromUrl(url) || 'stream', quality: variant.height ? variant.height+'p' : 'stream', ext, template })`.
6. `downloads.download({ url: blobUrl, filename, conflictAction:'uniquify', saveAs })`.
7. По завершении: задача → `state:'done'`, уведомление `«Готово: имя»`; `URL.revokeObjectURL` через 120 с или на `downloads.onChanged` → `complete`/`interrupted` (но только после того, как браузер точно забрал данные). Ошибка любого шага → `state:'error'`, `error` — русский текст, уведомление.
8. Задачи хранить не дольше 30 минут; `get-tasks` отдаёт только задачи вкладки.

**`blob:`-элемент** (`isBlob:true`): `tabs.sendMessage(tabId, { type:'download-blob', url, filename }, { frameId })`. Если ответа нет или `ok:false` → вернуть ошибку `MG.ERRORS.blobMse`.

### 7.4. `stat-url`
`fetch(url, { method:'HEAD', credentials:'include' })` (таймаут 6 с через `AbortController`); если `content-length` нет или метод не разрешён (405/501) → `GET` с `Range: bytes=0-0`, размер — из `content-range: bytes 0-0/12345`. Отдать `{ sizeBytes, mime, fileName }` (из `content-disposition`). Кэш в памяти на 5 минут по URL. Не бросать исключения наружу — `{ ok:false, error: MG.ERRORS.net }`.

### 7.5. `probe-stream`
`fetch(url, { credentials:'include', cache:'no-store' })` (таймаут 10 с), `text()` → `MG.parseM3u8(text, url)`; если `type === 'media'` — вернуть `{ type:'media', duration, segmentCount, encrypted, encryptionMethod, hasInit }` (без списка сегментов наружу — он не нужен popup'у и большой); если `master` — полный `variants`/`audio`. Ошибка сети → `{ ok:false, error }`.

## 8. Popup (`popup/popup.html`)

Ширина 380 px, высота до 600 px, тёмная тема: фон `#0b0f0c`, карточки `#121712`, границы `#1f2a21`, текст `#e8f5e9`, вторичный `#8aa08f`, акцент `#39FF14` (hover `#5bff3f`), опасность `#ff5f56`. Шрифт: `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`. Скругления 12–14 px, плавные переходы 150 мс, `prefers-reduced-motion` уважать. Никаких внешних шрифтов/картинок.

Структура:
1. **Шапка**: SVG-логотип (стрелка вниз в круге), «Media Grab», справа — иконка-шестерёнка (`options` → `runtime.openOptionsPage()`).
2. **Табы-фильтры** (segmented): `Все 12`, `Видео 3`, `Музыка 2`, `Картинки 7` (счётчики; пустые табы не скрывать, но приглушать).
3. **Поиск**: input с плейсхолдером «Поиск по названию или ссылке» (фильтрует по `name/url`).
4. **Главная кнопка «Скачать лучшее»**: показывает `MG.autoPick` → подпись вида `1080p · video.mp4` (или `аудио · mp3`, `поток · 1080p`). Неактивна, если выбрать нечего или `autoBest === false` (тогда вместо неё подсказка «Автовыбор выключен в настройках»).
   - Для `hls`-элемента: `probe-stream` → `pickHlsVariant(meta, { quality: preferredQuality, audioOnly: musicFirst && нет аудио-элементов? })` → `download-item` с `hlsPlaylist`.
5. **Список карточек**:
   - превью 56×56 (для картинок — сама картинка `object-fit: cover`, для видео — `poster` или иконка, для аудио — иконка ноты, для потока — иконка потока) с `loading="lazy"`, `referrerpolicy="no-referrer"`; если превью не загрузилось — иконка;
   - название (из имени файла/заголовка/URL), домен серым, чипы: вид, качество (`1080p`), размер (`42.1 МБ`, появляется после `stat-url`), `DOM`/`сеть`;
   - кнопка «↓» (скачать) — `aria-label="Скачать …"`;
   - для `hls`: кнопка «Варианты» раскрывает список: `1080p · 4.2 Мбит/с`, `720p · …`, аудиодорожки (`Аудио · ru`), у каждой — кнопка скачивания; если поток зашифрован — предупреждение-чип «🔒 защищённый поток»;
   - если у элемента есть активная задача — вместо кнопки прогресс-бар (`percent%`) и по завершении галочка «✓ Готово» / ошибка.
6. **Пустое состояние**: иконка, «На этой странице медиа не найдено», подсказка «Запустите видео или прокрутите страницу — список обновится сам».
7. **Футер**: «Всё локально · v1.0.0» и ссылка-текст «Настройки».
8. **Тосты** внизу: «Скачивание начато», «Готово: …», ошибки — автоскрытие 4 с.

Поведение:
- Вкладка: `const tabId = Number(new URLSearchParams(location.search).get('tabId')) || (await browser.tabs.query({active:true, currentWindow:true}))[0].id`. Поддержать `?tabId=` — нужно для отладки/тестов.
- При открытии: `browser.tabs.sendMessage(tabId, {type:'scan'})` (ошибки глотать) → пауза 300 мс → `get-media`.
- Опрос `get-media` каждые 1500 мс и `get-tasks` каждые 700 мс, пока popup открыт (`document.visibilityState === 'visible'`); очищать интервалы на `unload`.
- `stat-url` — фоном, не больше 4 одновременно; результат класть в `Map` по URL.
- Все тексты — через `textContent`; URL для превью — только `http(s)`/`blob:`; для `javascript:`/`data:` превью не ставить.
- Ошибки `runtime.sendMessage` («Could not establish connection») обрабатывать как «на этой странице расширение недоступно» (например, `about:*`, `addons.mozilla.org`).

## 9. Страница настроек (`options/options.html`)

Тот же стиль, ширина контента 720 px. Карточки-секции:
1. **Сохранение**: папка (`folder`, текст, плейсхолдер «Media Grab», подпись «подпапка в „Загрузках“»), переключатель «Спрашивать, куда сохранять» (`askWhereToSave`), поле «Шаблон имени файла» (`filenameTemplate`) с подсказкой токенов и живым примером (`MG.buildFilename` на демо-данных).
2. **Качество и автовыбор**: переключатель «Автовыбор лучшего качества» (`autoBest`), select «Предпочитаемое качество» (`best/2160/1440/1080/720/480/360`), select «Формат музыки» (`any/mp3/m4a/ogg/opus/wav/flac`) с примечанием «без конвертации — выбирается подходящая дорожка», переключатель «Музыка в приоритете» (`musicFirst`).
3. **Что показывать**: «Картинки» (`showImages`), «Медиа из сети» (`showNetwork`), «Минимальный размер картинки, px» (`minImageSize`, number 32–1024, шаг 8; неактивно при выключенных картинках).
4. **Уведомления**: «Сообщать о готовности загрузки» (`notifications`).
5. Кнопка «Сбросить настройки» (с подтверждением `confirm`-диалогом в стиле страницы — простой inline-подтверждающий блок, без `window.confirm`).
6. Футер: «Media Grab v1.0.0 · MIT · pythonistavp2» и «Всё хранится локально».

Поведение: автосохранение при `change` (`storage.local.set({ settings })` с дебаунсом 150 мс), тост «Сохранено», валидация (`folder` ≤ 60 символов, без `..`, `minImageSize` clamp 32..1024, `filenameTemplate` ≤ 100). Настройки по умолчанию — `MG.DEFAULTS` через `MG.normalizeSettings`.

## 10. Иконки

- `icons/icon.svg` — 128×128: тёмный скруглённый квадрат `#0b0f0c`, неоново-зелёная (`#39FF14`) стрелка вниз в круге/с уголками, лёгкое свечение (без внешних ресурсов, только shape/градиент).
- `icons/icon-48.png`, `icon-96.png`, `icon-128.png` — те же цвета, генерируются `tools/make-png-icons.py` (stdlib: `zlib`, `struct`; нарисовать программно: скруглённый квадрат + стрелка, с 4× суперсэмплингом; RGBA).

## 11. Публикация (артефакты в `store/` и `.github/`)

- `store/amo-listing.md` — название, краткое и полное описание (RU), категория, теги, обоснование каждого разрешения, что собирается (ничего), как проверить.
- `store/PUBLISHING.md` — пошагово: `git init` → `git remote add origin https://github.com/pythonistavp2/media-grab` → push; сборка `npx web-ext build`; подпись `npx web-ext sign --channel=listed --api-key=… --api-secret=…` (или zip → AMO Submit); где взять AMO API-ключи (`addons.mozilla.org/developers/addon/api/key/`); что **ключи не хранить в репозитории**; проверка через `about:debugging#/runtime/this-firefox`.
- `.github/workflows/release.yml` — на тег `v*`: `web-ext lint`, `web-ext build`, `web-ext sign` с секретами `WEB_EXT_API_KEY` / `WEB_EXT_API_SECRET`, загрузка XPI в GitHub Release.
- `README.md` — RU (+ краткое EN-описание в начале, как у Blur Shield): возможности, скриншоты (`store/screenshot-*.png` — плейсхолдеры, если нет), установка для проверки, ограничения, приватность и таблица разрешений, как помочь.
- `LICENSE` — MIT, `Copyright (c) 2026 pythonistavp2`. `.gitignore` — `node_modules/`, `web-ext-artifacts/`, `*.xpi`, `.env`, `tests/tmp/`.

## 12. Тесты и проверки (definition of done)

1. `npx web-ext lint -s .` (в temp-каталоге с установленным `web-ext`) — **0 ошибок**, предупреждения допустимы, но обоснованы.
2. Node-тесты (юнит) на `lib/shared.js` и `MG.scanDocument` (jsdom):
   - `classifyUrl` (все расширения, query, blob/data, сегменты);
   - `guessQuality`, `parseSrcset`/`pickSrcset`, `sanitizeFilename`, `buildFilename`, `humanSize`;
   - `parseM3u8` master/media (относительные URL, BYTERANGE, MAP, KEY, сортировка вариантов), `pickHlsVariant`;
   - `autoPick`: musicFirst, приоритет формата, качество 1080 при наличии 2160/720/1080, отсутствие 1080 → 720, только картинки, `showImages=false`;
   - `mergeItems`: дедуп DOM/сеть, фильтры;
   - `scanDocument` на HTML-фикстуре: video/source/poster, img+srcset, picture, background-image, a[href=.mp3], фильтр мелких картинок, `blob:`.
   - запуск: `node --test tests/unit/` (jsdom — из temp-каталога; путь передавать через `NODE_PATH`, в проекте зависимостей нет).
3. Ручной чек-лист (в `store/PUBLISHING.md` или `QA-CHECKLIST.md`): загрузка через `about:debugging` → «Загрузить временное дополнение» → выбрать `manifest.json`; проверить на локальной странице с mp4/webm/mp3/m4a/картинками и на HLS-потоке (ffmpeg-сгенерированный `test.m3u8` + `.ts`).
4. Никаких секретов/токенов/персональных данных в репозитории; в `store/PUBLISHING.md` — только заглушки вида `YOUR_API_KEY`.

## 13. Критерии приёмки

- [ ] Манифест валиден, `web-ext lint` без ошибок; расширение устанавливается в Firefox 142+ как временное и грузится без ошибок в консоли.
- [ ] Popup в тёмной теме с неоново-зелёным акцентом: шапка, табы со счётчиками, поиск, кнопка «Скачать лучшее», карточки с превью/чипами/кнопками, пустое состояние, футер.
- [ ] На странице с видео/аудио/картинками список наполняется из DOM, счётчики и бейдж на иконке совпадают.
- [ ] Медиа из сетевых запросов (mp4/m3u8 без расширения в DOM) появляются в списке при `showNetwork`.
- [ ] Скачивание прямого файла кладёт его в `Загрузки/<folder>/` с именем по шаблону; дубликаты получают `(1)`.
- [ ] HLS-поток: `probe-stream` показывает варианты качества, скачивание собирает сегменты, показывает прогресс, файл открывается в VLC/mpv; зашифрованный DRM/SAMPLE-AES — понятная ошибка.
- [ ] Автовыбор: при `musicFirst` на странице с mp3 и видео кнопка «Скачать лучшее» предлагает аудио; при `preferredQuality=720` из 1080/720/480 выбирается 720; при `preferredAudioFormat=mp3` выбирается mp3, если он есть.
- [ ] Настройки сохраняются, применяются без перезапуска (popup читает их при каждом открытии), «Сбросить» возвращает дефолты.
- [ ] Блоб-видео: обычный Blob скачивается через `<a download>`, MSE — понятное сообщение, без исключений в консоли.
- [ ] Нет сетевых запросов, кроме медиа-URL пользователя; нет `eval`, внешних скриптов и сбора данных.
- [ ] README, LICENSE, `store/amo-listing.md`, `store/PUBLISHING.md`, workflow — на месте.
