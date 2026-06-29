# Motocomfort Pricelist Collector

Chrome-расширение (MV3) для сбора прайс-листов поставщиков и загрузки в inbox плагина **madmdfactory** на motocomfort.ru.

Спецификация API: [EXTENSION_API.md](../../EXTENSION_API.md)  
Описание серверной части: [FILES_FEATURE.md](../../FILES_FEATURE.md)

## Возможности

- Подключение к сайту через `connect` / `status` (cookie-сессия Webasyst)
- Загрузка настроек поставщиков (`config` → `file_acquisition`)
- Сбор с сайтов поставщиков (`extension_web`) — вкладка браузера, обход Cloudflare пользователем
- Чтение локальных файлов (`local`) через Native Messaging Host (Windows)
- Ручная загрузка файла в popup
- Мост `postMessage` со страницей `#/files` в бэкенде

## Сборка

```bash
cd motocomfort/pricelist-collector
npm install
node scripts/generate-icons.mjs
npm run build
```

Результат в `dist/`. Загрузите папку в Chrome: `chrome://extensions` → «Загрузить распакованное».

## Первый запуск

1. Войдите в бэкенд Webasyst: `https://motocomfort.ru/webasyst/`
2. В плагине настройте поставщиков: `#/suppliers` → «Настройки файла»
3. Установите расширение из `dist/`
4. В popup укажите URL сайта → **Подключить**
5. **Собрать прайсы** или загрузите файл вручную
6. Проверьте inbox: `#/files` — статус `pending`, через ~60 с cron импортирует в каталог

## Native Messaging Host (локальные файлы)

Для режима `local` (UNC/локальный путь) установите host:

```powershell
cd native
.\install.ps1 -ExtensionId "ВАШ_EXTENSION_ID"
```

ID расширения смотрите на `chrome://extensions` после загрузки.

Host читает файл по пути из настроек поставщика и отдаёт base64 расширению.

Проверка host вручную:

```powershell
'{"action":"ping"}' | powershell -File read-file-host.ps1
```

## Интеграция со страницей «Файлы»

Страница бэкенда может отправлять `postMessage`:

| type | Описание |
|------|----------|
| `MC_PRICELIST_PING` | Проверка установки расширения |
| `MC_PRICELIST_CONNECT` | `{ siteUrl }` — подключение |
| `MC_PRICELIST_STATUS_REQUEST` | Проверка сессии |

Источник страницы: `motocomfort-admin`, ответ расширения: `motocomfort-pricelist`.

## Порядок API

1. `GET connect` — получить `endpoints` (далее URL не хардкодить)
2. `GET status` — опционально, проверка сессии и прав
3. `GET config` — поставщики с включённым «Участвует в сборе расширением»; `suppliers: []` — нормальный ответ, не ошибка
4. `POST upload` — загрузка файла

При ошибке `config` (500) расширение повторяет запрос до 3 раз, затем проверяет `status` (сессия, `plugin.madmdfactory.suppliers`) и показывает диагностику.

## Отладка

- Service worker: `chrome://extensions` → «service worker» у расширения
- Ошибки API: убедитесь, что cookie сессии активна и есть право `plugin.madmdfactory.suppliers`
- **Пустой список поставщиков** — не ошибка: включите сбор в Поставщики → Настройки файла
- **Ошибка config (500)** — проверьте `files/status` (должен быть `connected: true`), права suppliers, `wa-log/php.log`
- Cloudflare: вкладка поставщика открывается активной — пройдите проверку, затем расширение ищет ссылку по `download_hint`
- Локальные пути: проверьте `allowed_origins` в `native/host-manifest.json`

## Структура

```
src/
  background/     service worker, API, оркестратор
  collectors/     local + web сборщики
  content/        bridge + supplier-collector
  popup/          UI
  shared/         типы, storage, utils
native/           PowerShell Native Messaging Host
```

## Порядок вызовов в расширении

`connect` → `status` → `config` → `upload`. Все URL после первого `connect` берутся из `endpoints` ответа.
