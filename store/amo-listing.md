# Media Grab — карточка для addons.mozilla.org

Готовые тексты для формы «Submit a new add-on» на addons.mozilla.org: название, краткое и полное описание, категория, теги, обоснование разрешений, ответы ревьюеру, подписи к скриншотам. Сам процесс публикации — в [`PUBLISHING.md`](PUBLISHING.md).

> Названия полей в форме AMO могут слегка отличаться от подписей ниже — ориентируйся по смыслу. Всё, что в блоках кода, можно копировать целиком.

---

## 1. Название (Name)

```
Media Grab — видео, музыка и картинки
```

- Ровно как `name` в `manifest.json` (37 символов при лимите AMO 50).
- Короткое имя (`short_name`): `Media Grab`.

## 2. Краткое описание (Summary)

Лимит AMO — 250 символов. Вариант ниже — 215 символов:

```
Находит видео, музыку и картинки на открытой странице и скачивает выбранное: прямые файлы и HLS-потоки без DRM, с выбором качества и автовыбором лучшего варианта. Всё работает локально: без аккаунтов и сбора данных.
```

## 3. Полное описание (Description)

Текст ниже — в Markdown (заголовки, списки, **жирный**), около 5700 символов при лимите AMO 15 000. Как именно AMO отобразит эту разметку, заранее не гарантировано: перед отправкой вставь текст в поле Description на форме и посмотри, как он выглядит; если разметка не применилась или отображается криво — поправь под форматирование редактора AMO (при необходимости замени на HTML). Таблиц в описании не держим — полная версия с таблицами есть в README. Текст вставляется в поле Description целиком:

```markdown
**Media Grab находит на открытой странице видео, музыку и картинки, которые страница отдаёт напрямую, и скачивает выбранное — с выбором качества, автовыбором лучшего варианта и HLS-потоками. Всё работает локально: без аккаунтов, телеметрии и сторонних сервисов.**

**Что делает**

- Видео: mp4, webm, mov, m4v, ogv, mkv — из плеера на странице, ссылок на файл и сетевых запросов.
- Музыка и аудио: mp3, m4a, aac, ogg, opus, wav, flac.
- Картинки: jpg, png, webp, gif, avif, bmp — включая srcset (берётся самый крупный вариант), picture и CSS-фоны. Мелкие иконки отсекаются порогом размера.
- HLS-потоки (m3u8): находит плейлист, показывает варианты качества и аудиодорожки, скачивает сегменты и склеивает их в один файл. Работает с незашифрованными потоками и с AES-128.
- Выбор качества: у потока — список вариантов («1080p · 4.2 Мбит/с», аудиодорожки), у карточки — качество, размер файла и источник (DOM или сеть).
- «Скачать лучшее»: автовыбор — музыка в приоритете, затем видео нужного качества, потом поток, аудио, картинка. На кнопке написано, что именно уйдёт в загрузки.
- Медиа из сети: то, что плеер запросил скриптом и чего нет в разметке, тоже попадает в список.
- Счётчик на иконке: сколько медиа нашлось на вкладке.

**Как пользоваться**

1. Открой страницу, где есть видео, музыка или картинки. Если плеер подгружает ролик при старте — запусти его: список обновится сам.
2. Кликни иконку Media Grab на панели браузера. Если её не видно — она в меню «Расширения».
3. Выбери вкладку «Все», «Видео», «Музыка» или «Картинки» — или найди нужное через поиск по названию и ссылке.
4. Нажми «Скачать лучшее» либо «↓» у нужной карточки. У HLS-потока сначала открой «Варианты» и выбери качество или аудиодорожку.
5. Файлы сохраняются в «Загрузки/Media Grab/». У потока на месте кнопки виден прогресс склейки, по завершении — «✓ Готово» и уведомление.

Настройки — шестерёнка в шапке окна расширения или about:addons → Media Grab → «Настройки». Изменения применяются сразу.

**Настройки**

- Папка — подпапка в «Загрузках», по умолчанию Media Grab. Пустое поле — сохранять прямо в «Загрузки».
- «Спрашивать, куда сохранять» — диалог «Сохранить как» перед каждой загрузкой; по умолчанию выключено.
- «Автовыбор лучшего качества» — кнопка «Скачать лучшее»; по умолчанию включено.
- «Предпочитаемое качество» — лучшее из доступных или не выше 2160 / 1440 / 1080 / 720 / 480 / 360p; по умолчанию — лучшее.
- «Музыка в приоритете» — если на странице есть аудио, «Скачать лучшее» берёт музыку, а не видео; по умолчанию включено.
- «Формат музыки» — любой, mp3, m4a, ogg, opus, wav или flac. Конвертации нет: выбирается подходящая дорожка из тех, что есть; по умолчанию — любой.
- «Картинки» и «Минимальный размер картинки» — показывать картинки и скрывать те, у которых обе стороны меньше порога (по умолчанию 120 px).
- «Медиа из сети» — показывать медиа из сетевых запросов страницы; по умолчанию включено.
- «Уведомления» — сообщение «Готово: имя файла» или ошибка загрузки; по умолчанию включено.
- «Шаблон имени файла» — по умолчанию {name}_{quality}. Токены: {name}, {quality}, {domain}, {date}.

**Ограничения**

- DRM (Widevine, PlayReady, Netflix и подобные) не скачивается.
- Из шифрованных потоков поддерживается только AES-128; SAMPLE-AES и другие методы — отказ с понятным сообщением.
- DASH (.mpd) и раздельные аудио- и видеодорожки DASH не поддерживаются.
- Конвертации форматов нет — сохраняется то, что отдаёт страница.
- Потоки, доступные только по авторизации или подписанной ссылке, недоступной расширению, не скачиваются.
- blob:-ссылки: обычный Blob сохраняется кнопкой в контексте страницы (в папку загрузок по умолчанию), а MSE/MediaSource-поток скачать нельзя — расширение так и скажет.
- Сегменты HLS склеиваются в памяти; лимит — 500 МБ, при превышении склейка останавливается с понятным сообщением, поэтому потоки больше ~300–500 МБ лучше так не тянуть.
- Сайты, которые требуют свой Referer или подпись, могут ответить 403: расширение обращается к медиа-адресу с твоими cookie, но заголовки не подменяет.
- Внутренние страницы Firefox (about:*) и addons.mozilla.org расширению недоступны.
- Расширение берёт то, что страница отдаёт напрямую, — это не универсальный загрузчик «всего с любого сайта».

**Приватность**

- Расширение не собирает и не передаёт никакие данные: нет аккаунтов, телеметрии, аналитики, рекламы и сторонних сервисов.
- В манифесте указано data_collection_permissions: none.
- Сетевые запросы — только к медиа-адресам, открытым на странице: HEAD/Range для размера файла, GET плейлиста m3u8, GET сегментов потока.
- Проверки обновлений через GitHub нет.
- Настройки хранятся локально (storage.local), найденное медиа — в storage.session до закрытия вкладки.
- Нет eval, внешних скриптов, шрифтов и картинок — только файлы расширения.

**Разрешения**

- downloads — сохранить файл в «Загрузки» и узнать о его завершении или ошибке.
- storage — настройки и служебные данные вкладки локально.
- tabs — номер и адрес вкладки, бейдж со счётчиком, команды сканеру страницы.
- webRequest — только наблюдение за сетевыми запросами вкладки: без блокировки, без изменения запросов и без чтения их тел.
- notifications — уведомления «Готово: имя файла» и об ошибках.
- Доступ к сайтам (<all_urls>) — сканер страницы на любом сайте, запросы к медиа-адресам (в том числе на CDN) и наблюдение за запросами вкладки.

**Совместимость**

Firefox 142 и новее, Manifest V3. Чистый JavaScript, без сборщиков и внешних библиотек.

**Что нового в 1.0.0**

Первый выпуск: поиск видео, музыки и картинок в разметке и сетевых запросах, выбор качества, автовыбор «Скачать лучшее», HLS-потоки с вариантами качества и аудиодорожками (включая AES-128), скачивание blob-ссылок, тёмный интерфейс с неоново-зелёным акцентом, страница настроек.
```

## 4. Категория

- Основная: **Photos, Music & Videos** (в русском интерфейсе — «Фото, музыка и видео»).
- Вторая, если форма даёт выбрать две: **Download Management** («Управление загрузками»).

Названия в выпадающем списке AMO могут отличаться формулировкой — бери ближайшие по смыслу из списка формы. Третью категорию не добавлять.

## 5. Теги (Tags)

```
media, video, audio, music, images, download, hls, m3u8, downloader
```

AMO подставляет теги из своего списка — выбирай подходящие из подсказок формы, всё подряд не отмечай. Если какого-то тега в подсказках нет, обойдись без него.

## 6. Обоснование разрешений (для ревьюера)

Что указано в `manifest.json`:

```
"permissions": ["downloads", "storage", "tabs", "webRequest", "notifications"],
"host_permissions": ["<all_urls>"]
```

| Разрешение | Зачем (по делу) | Подробнее для ревьюера |
|---|---|---|
| `downloads` | Сохранить файл в «Загрузки» | `downloads.download()` с `filename` (подпапка + имя по шаблону) и `conflictAction: 'uniquify'`; `downloads.onChanged` — чтобы показать «Готово»/ошибку и обновить прогресс HLS-задачи |
| `storage` | Настройки и зеркало списка медиа | `storage.local` под ключом `settings`; `storage.session` под ключом `tabMedia` — чтобы event page мог выгрузиться из памяти без потери списка |
| `tabs` | Вкладка, бейдж, команды странице | `tabs.query`/`tabs.sendMessage` (сообщения `scan` и `download-blob`), `tabs.onRemoved`/`tabs.onUpdated` для очистки данных вкладки, `action.setBadgeText` со счётчиком |
| `webRequest` | Найти медиа в сетевых запросах | Только `webRequest.onBeforeRequest` и `webRequest.onHeadersReceived` с фильтром `urls: ['<all_urls>']`, `types: ['media', 'xmlhttprequest', 'other', 'object']`. Без `blocking`, без `requestBody`, без изменения запросов и заголовков |
| `notifications` | Сообщение о готовности или ошибке загрузки | `notifications.create()` по событию `downloads.onChanged`; отключается в настройках (`notifications`) |
| `host_permissions: <all_urls>` | Сканер страницы и запросы к медиа-адресам | Content script `content/media-scanner.js` подключается на все страницы (`matches: ['<all_urls>']`, `all_frames: true`); `fetch` к медиа-адресам (размер файла, плейлист `.m3u8`, сегменты) — они часто лежат на CDN с другим доменом, заранее домены неизвестны; тот же фильтр нужен для `webRequest` |

## 7. Поле «Notes to Reviewer» — готовый текст

```
Hello! Media Grab is a local-only utility: it lists media the current page serves directly (video, audio, images, HLS streams — unencrypted or AES-128) and downloads what the user picks.

No data is collected or transmitted: no analytics, no accounts, no third-party servers, no update check. In manifest.json: data_collection_permissions.required = ["none"]. The only network requests go to media URLs already loaded by the page: HEAD / Range request for the file size, GET of an .m3u8 playlist, GET of stream segments. Requests use fetch() with credentials: 'include'; headers are never spoofed or replaced — the only header the extension adds is the standard Range header for partial requests (a bytes=0-0 probe to learn the file size, and EXT-X-BYTERANGE segments for HLS).

Why <all_urls>:
1) the page scanner (content script) must work on any site, since we can't know in advance where the user will watch media;
2) webRequest observes tab requests to find media that is not in the DOM;
3) fetch requests go to media URLs, often on a CDN host different from the page;
4) the content script also handles blob: links on any page (download-blob message).

Why webRequest:
- observation only: webRequest.onBeforeRequest and webRequest.onHeadersReceived;
- filter: urls ['<all_urls>'], types ['media', 'xmlhttprequest', 'other', 'object'];
- no 'blocking' option, no webRequestBlocking permission, no requestBody, no modification of requests or headers;
- a candidate is stored only if its URL has a media extension or its response Content-Type is video/*, audio/*, image/* or HLS (application/vnd.apple.mpegurl, application/x-mpegurl). HTML/JSON/JS/CSS/font responses are discarded;
- candidates are kept per tab in memory (mirrored in storage.session) and dropped when the tab is closed or navigates.

Why tabs: tab id and URL, badge text with the found-items count (action.setBadgeText), messaging to the content script (rescan, download a blob: link), and clearing per-tab state on navigation/close.

Why downloads: saving files to the Downloads folder (subfolder + filename template, conflictAction 'uniquify') and tracking completion/errors via downloads.onChanged.

Why notifications: "Done: <filename>" / error message; can be turned off in options.

Why storage: settings in storage.local, per-tab media mirror in storage.session.

Code: plain classic JavaScript, no bundler, no minification, no external libraries, no remote code, no eval / new Function / innerHTML with external data. All sources are inside the submitted archive and readable as is.

To verify:
1. Firefox 142+, about:debugging#/runtime/this-firefox -> "Load Temporary Add-on..." -> manifest.json.
2. Open any local page with <video>, <audio> and <img> (a plain HTML file with a few local media files works). The toolbar badge shows the number of found items; click the icon.
3. Check tabs with counters, search, "Скачать лучшее" (Download best) button, cards with previews, quality/size chips and a download button; the "DOM"/"сеть" chip shows the source.
4. Download a direct file: it goes to Downloads/Media Grab/, filename follows the template, a repeated download gets "(1)".
5. HLS: create a local test stream, e.g. ffmpeg -i input.mp4 -c copy -f hls -hls_time 4 test.m3u8 (a master playlist with several variants works too). In the popup open "Варианты" (Variants), pick a quality, download; progress is shown, the resulting .ts file plays in VLC/mpv. An encrypted SAMPLE-AES playlist produces a clear error message.
6. Options page (gear icon in the popup header): change quality or "music first", reopen the popup — settings apply without restart; "Сбросить настройки" returns defaults.
7. Network panel: no requests except the media URLs of the page. No eval, no remote scripts.
```

## 8. Что нового в 1.0.0 (Release notes)

```
Первый выпуск Media Grab: видео, музыка и картинки со страницы, выбор качества, автовыбор «Скачать лучшее», HLS-потоки (варианты качества, аудиодорожки, AES-128), скачивание blob-ссылок, тёмный интерфейс с неоново-зелёным акцентом и страница настроек. Всё работает локально.
```

## 9. Скриншоты: тексты (сами картинки — `store/screenshot-*.png`)

Для листинга в AMO нужен хотя бы один скриншот; файлы лежат в `store/` и сняты в реальном Firefox с тестовой страницы (окно расширения — 500 px по ширине, страница настроек — 1280 px). Всего шесть картинок.

| Файл | Заголовок (подпись) | Alt-текст |
|---|---|---|
| `store/screenshot-1-popup.png` | Список медиа на странице | Окно Media Grab: вкладки «Все», «Видео», «Музыка», «Картинки» со счётчиками, поиск, кнопка «Скачать лучшее» и карточки видео, аудио и картинок с превью, качеством, размером и кнопкой «↓» |
| `store/screenshot-2-best.png` | «Скачать лучшее» — автовыбор | Окно Media Grab после автовыбора: подпись «аудио · mp3» под кнопкой «Скачать лучшее» и карточка с отметкой «✓ Готово» |
| `store/screenshot-3-hls.png` | Варианты HLS-потока | Раскрытый список вариантов потока: «720p · 800 Кбит/с», «360p · 400 Кбит/с» с кодеками и кнопками скачивания |
| `store/screenshot-4-options.png` | Настройки | Страница настроек: папка в «Загрузках», шаблон имени файла, предпочитаемое качество, «Музыка в приоритете», формат музыки, фильтр картинок, уведомления |
| `store/screenshot-5-progress.png` | Загрузка потока | Карточка потока с прогресс-баром во время склейки сегментов |
| `store/screenshot-6-empty.png` | Пустая вкладка | Окно Media Grab на странице без медиа: «На этой странице медиа не найдено» и подсказка |

## 10. Чего в карточке быть не должно

- Обещаний «скачивает всё с любого сайта», «любое видео из интернета», «обходит защиту» — формулировка только «видео, музыка и картинки, которые страница отдаёт напрямую», HLS без DRM.
- Выдуманных цифр: количества пользователей, рейтинга, отзывов, дат релизов.
- Упоминания Chrome, Edge, Safari и других браузеров — расширение только для Firefox 142+.
- Ссылки на страницу самого дополнения в AMO (её ещё нет) — только профиль автора: <https://addons.mozilla.org/ru/firefox/user/20338543/>.
- Названий сторонних сервисов, программ и сайтов «для проверки».
- Ключей, токенов, e-mail и любых личных данных.
