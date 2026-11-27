# DayTrace для Chrome

Расширение будет передавать контекст активной вкладки локальному приложению DayTrace.
В фазе №3 Service Worker на TypeScript и Manifest V3 по клику на иконку выводит
один снимок активной вкладки. Обработка событий переключения, учёт времени
и связь с настольным приложением запланированы на следующие фазы.

Для разработки нужны Node.js 22 или новее с npm, Git и Google Chrome с поддержкой
Manifest V3. На macOS также проверены Node.js 26 и Chrome 158. Сборка использует
локальный `tsc` и стандартные модули Node.js. Chrome запускает готовый JavaScript.

```text
extension/
  README.md
  package.json           # npm-команды и зависимости для разработки
  package-lock.json      # точные версии для npm ci
  tsconfig.json          # строгая проверка и параметры компиляции
  public/
    manifest.json        # имя, версия и путь к Service Worker
  scripts/
    build.mjs            # запуск tsc и копирование manifest
  src/
    service-worker.ts    # события запуска и диагностика по клику
    active-tab.ts        # запросы окна и вкладки через Chrome API
    context.ts           # типы результата и чистая нормализация
  tests/
    active-tab.test.mjs  # сценарии с подменой Chrome API
    context.test.mjs     # табличные проверки URL и модели
  dist/                  # результат сборки, исключён из Git
    active-tab.js
    context.js
    manifest.json
    service-worker.js
```

## Сборка и разработка

Выполните из корня DayTrace:

```sh
cd extension
npm ci
npm run typecheck
npm test
npm run build
```

`typecheck` проверяет типы без генерации файлов. `build` разбирает исходный manifest
как JSON, компилирует TypeScript и после успешной компиляции копирует manifest в `dist/`.
`npm test` собирает расширение и запускает встроенный `node:test` над тем же
JavaScript, который загружает Chrome. Тесты используют вымышленные данные и подмену
Chrome API, поэтому им не нужны Chrome, сеть или Desktop. Исходники находятся
в `src/` и `public/`. Корневой `.gitignore` исключает `node_modules/` и `dist/`.

На macOS и Windows команда `npm run dev` выполняет начальную сборку и повторяет её
после изменений в `src/`, `public/`, `tsconfig.json` или `scripts/`. Дождитесь
`Built extension in dist/`, затем нажмите **Обновить** на карточке расширения
в Chrome. Остановить наблюдение можно сочетанием Ctrl+C. На Linux используйте
`npm run build` после правок: встроенный `node --watch-path` доступен на macOS и Windows.

## Установка в Chrome на macOS

1. Соберите расширение командами выше. Откройте Google Chrome, при необходимости
   запустите его командой `open -a "Google Chrome"`.
2. Перейдите на `chrome://extensions/` и включите **Режим разработчика**.
3. Нажмите **Загрузить распакованное расширение** (Load unpacked) и выберите
   `extension/dist/`. В диалоге Mac можно нажать Cmd+Shift+G и ввести полный путь
   к этой папке. Итоговый `manifest.json` должен лежать прямо в выбранной папке.
4. Если DayTrace уже загружен, нажмите **Обновить** (Reload). Если Chrome запросит
   разрешение `tabs`, оно нужно для чтения заголовка и URL вкладки. Убедитесь, что
   **DayTrace 0.1.0** включён. Кнопка **Ошибки** на карточке показывает причины
   сбоев.
5. Нажмите ссылку **Service Worker** на карточке и откройте вкладку **Console**.
   Убедитесь, что в фильтрах консоли включён уровень **Info**.

```text
[DayTrace] Service worker loaded (version 0.1.0)
[DayTrace] Extension installed or updated (install)
[DayTrace] Chrome profile started
```

Первая строка появляется при каждом запуске worker. Строка установки или обновления
содержит причину события `onInstalled` и может появиться до открытия DevTools.
Последняя строка относится к запуску профиля Chrome, поэтому простое нажатие
**Обновить** её не вызовет. Фоновый процесс может остановиться после простоя.
Ссылка **Service Worker (inactive)** позволяет снова запустить его для диагностики.
Открытые DevTools могут удерживать worker активным.

См. [загрузку расширения](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world)
и [отладку Service Worker](https://developer.chrome.com/docs/extensions/get-started/tutorial/service-worker-events).

## Проверка снимка вкладки

Закрепите DayTrace через меню **Расширения**, чтобы его иконка была видна на панели.
Оставьте консоль Service Worker открытой, затем верните фокус обычному окну Chrome.
Щёлкните по иконке DayTrace в окне с нужной вкладкой. В консоли будет
`[DayTrace] Active tab information:` и объект с результатом, например:

```json
{
  "tabId": 15,
  "windowId": 3,
  "title": "DayTrace",
  "domain": "github.com",
  "occurredAtUtc": "2026-11-27T09:30:00.000Z"
}
```

| Что открыть или сделать | Что проверить в консоли |
|---|---|
| `https://github.com/b450b/DayTrace` | `github.com`, текущий заголовок, оба ID и время UTC. Значения ID и заголовка меняются. |
| `https://www.youtube.com` | Hostname фактически открытой страницы, включая поддомен. |
| `chrome://settings/` | `[DayTrace] Active tab unavailable: unsupported-url`. |
| Новая вкладка | Служебный URL даёт `unsupported-url`, отсутствующий URL даёт `missing-url`. Если New Tab заменён обычной HTTP(S)-страницей, вернётся её снимок. |
| Два обычных окна с разными сайтами | Активируйте каждое окно и нажмите его иконку. Домен и `windowId` должны соответствовать этому окну. |
| Страница с кириллицей или эмодзи в заголовке | Заголовок отображается с теми же символами. |
| Перезагрузка DayTrace | Нажмите **Обновить** на карточке, при необходимости снова откройте консоль. На очередной клик возвращается свежий снимок. |

Если DevTools перехватили фокус, сначала щёлкните по обычному окну. Заголовок может
меняться во время загрузки. Для повторной проверки нажмите иконку после загрузки.

## Как получается снимок

`getActiveTabInfo()` вызывает `chrome.windows.getLastFocused()` и проверяет, что
окно сфокусировано, имеет ID, относится к типу `normal`, не свёрнуто и не в инкогнито.
`chrome.tabs.query({ active: true, windowId })` ограничивает поиск этим окном.
Перед возвратом снимка `tabs.get()` заново читает вкладку, а `windows.get()`
сверяет окно. Если Chrome показывает, что вкладка переместилась или потеряла
активность, снимок отбрасывается. Это последовательные вызовы, поэтому между
последней проверкой и возвратом результата возможна смена фокуса.
Свойство `focused` описывает окно Chrome, системное активное приложение
браузерный API не определяет. [Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs)
и [Windows API](https://developer.chrome.com/docs/extensions/reference/api/windows).

`TabInfo` содержит только `tabId`, `windowId`, `title`, `domain` и `occurredAtUtc`.
Для `https://docs.example.com:8443/notes?draft=1#part` доменом будет
`docs.example.com`: стандартный `URL.hostname` сохраняет поддомены и исключает
порт, учётные данные, путь, параметры и фрагмент. Принимаются только HTTP и HTTPS.
Служебные схемы и некорректные URL дают `unsupported-url`. Пустой или отсутствующий
URL даёт `missing-url`. Пустой или отсутствующий заголовок становится `null`.
Пробелы по краям заголовка удаляются, Unicode сохраняется. Если заголовок содержит
исходный URL целиком, он заменяется на `null` для защиты от вывода полного адреса.

Вместо объекта вкладки операция может вернуть `status: "unavailable"` и причину.
Например, пустой результат поиска даёт `no-active-tab`, а отклонение запроса Chrome
даёт `api-error`. В консоль выводится код, без текста исключения и исходного URL.
Диагностика запускается только по клику. Метаданные не сохраняются и не отправляются.

## Типичные ошибки

| Симптом | Что проверить |
|---|---|
| Chrome не находит `manifest.json` | Выполнить сборку и выбрать папку `extension/dist/`. |
| Service worker failed to register | Открыть **Ошибки** на карточке расширения. Проверить путь, синтаксис JS и `background.type` в исходном manifest, затем пересобрать. |
| Неверное имя `background.js` или другого файла | Manifest этой сборки указывает `service-worker.js`. Этот файл должен лежать рядом с `dist/manifest.json`. |
| Не найден TypeScript или локальная зависимость | Выполнить `npm ci` из каталога `extension/`. |
| Ошибка TypeScript | Запустить `npm run typecheck` и исправить показанный файл. После исправления пересобрать. |
| Chrome показывает старый код | Дождаться успешной пересборки, нажать **Обновить** и снова открыть консоль worker. |
| Worker неактивен | Это штатное состояние после простоя. Нажать ссылку worker, чтобы открыть диагностику. |

## Разрешения

Manifest фазы №3 запрашивает только `tabs`, чтобы читать `url` и `title` через
Chrome API. `activeTab` даёт временный доступ после действия пользователя, а
дальнейшее наблюдение должно работать по событиям Chrome. Инкогнито отключено
через `incognito: "not_allowed"`. Код также проверяет флаги окна и вкладки.
Хостовые разрешения, `storage` и `nativeMessaging` отсутствуют.
[Разрешения Chrome](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions).

См. [окружение и план проверок на macOS](../docs/chrome-extension/development-macos.md)
и [архитектуру интеграции](../docs/chrome-extension/integration-contract.md).
