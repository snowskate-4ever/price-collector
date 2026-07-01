# Native Messaging Host

Читает локальные и UNC-файлы для режима `local` в настройках поставщика.

## Установка

1. Соберите расширение и загрузите в Chrome (`dist/`)
2. Скопируйте **ID расширения** с `chrome://extensions`
3. Запустите от имени пользователя:

```powershell
.\install.ps1 -ExtensionId "abcdefghijklmnopqrstuvwxyz123456"
```

Скрипт создаёт `host-manifest.json` и прописывает ключ в реестр:
`HKCU\Software\Google\Chrome\NativeMessagingHosts\com.motocomfort.pricelist`

## Протокол

Запрос (stdin, одна строка JSON):

```json
{"action":"ping"}
{"action":"read_file","path":"\\\\server\\share\\price.xlsx"}
```

Ответ (stdout):

```json
{"ok":true,"version":"1.0.0"}
{"ok":true,"name":"price.xlsx","base64":"...","mtime":"2026-06-19T12:00:00.0000000Z"}
```

## Безопасность

- Host выполняется от имени текущего пользователя Windows
- `allowed_origins` в manifest ограничивает вызов только вашим extension ID
