# DayTrace для Chrome

Service Worker на TypeScript и Manifest V3 обновляет контекст активной вкладки по
событиям Chrome и передаёт снимки тестовому локальному Host на macOS. Фаза №6
добавляет production-сборку и общие данные контракта. Сквозное подключение к
Windows-приложению ожидает C# BrowserHost и IPC. [Проверка Host на macOS](../tools/native-host-macos/README.md) ·
[Подключение на Windows](../docs/chrome-extension/integration-windows.md).

Для разработки нужны Node.js 22 или новее с npm, Git и Google Chrome 120 или новее.
Версии установленного окружения приведены в документации macOS. Сборка использует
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
    build.mjs            # tsc, manifest и имя Host для сборки
  src/
    service-worker.ts    # запуск, подписки runtime и локальная диагностика
    browser-events.ts    # подписки вкладок и окон
    activity-tracker.ts  # состояние, защита от гонок и публикация
    active-tab.ts        # запросы окна и вкладки через Chrome API
    context.ts           # типы результата и чистая нормализация
    native-host-config.d.ts
    native-messaging.ts  # Port, handshake, ACK, resync и повторные попытки
    native-protocol.ts   # v1, снимок и валидация
  tests/
    active-tab.test.mjs  # сценарии с подменой Chrome API
    activity-tracker.test.mjs
    browser-events.test.mjs
    build-config.test.mjs
    contract-fixtures.test.mjs
    context.test.mjs     # табличные проверки URL и модели
    native-messaging.test.mjs
    native-protocol.test.mjs
    service-worker.test.mjs
  dist/                  # результат сборки, исключён из Git
    active-tab.js
    activity-tracker.js
    browser-events.js
    context.js
    manifest.json
    native-host-config.js
    native-messaging.js
    native-protocol.js
    service-worker.js
  dist-prod/             # отдельная production-сборка, исключена из Git
contracts/native-messaging/ # общие fixtures и Windows-шаблон
tools/native-host-macos/ # рядом с extension/, тестовый Host и установка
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

`typecheck` проверяет типы без генерации файлов. `build` проверяет исходный manifest,
компилирует TypeScript, копирует manifest и пишет выбранное имя Host в `dist/`.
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
   новое разрешение Native Messaging, оно нужно для локального канала с Host.
   Разрешение `tabs` используется для чтения заголовка и URL вкладки. Убедитесь, что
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

## Ручная проверка отслеживания

Закрепите DayTrace через меню **Расширения**, чтобы его иконка была видна на панели.
Оставьте консоль Service Worker открытой, затем верните фокус обычному окну Chrome.
Один клик по иконке включает подробную диагностику и запрашивает свежий
`state_sync` через тот же контроллер. Следующий клик отключает подробности.
По умолчанию консоль показывает только тип, статус и код причины. Заголовок,
домен и ID доступны в подробном режиме до завершения текущего worker.

```text
[DayTrace] Detailed diagnostics enabled
[DayTrace] state_sync (active)
[DayTrace] activity_changed (active)
[DayTrace] activity_stopped (inactive: browser-unfocused)
```

Дальнейшие шаги выполняйте без повторных кликов по DayTrace.

| Действие на macOS | Ожидаемый результат |
|---|---|
| 1. Переключиться между GitHub, YouTube и Wikipedia | `activity_changed` с данными выбранной вкладки. |
| 2. Быстро переключить три вкладки подряд | Последний снимок соответствует текущей вкладке. Мгновенные промежуточные снимки могут объединиться. |
| 3. Перейти с GitHub на Wikipedia в той же вкладке | Тот же `tabId` и новый hostname. Во время навигации возможен `navigation-pending`, а заголовок нового сайта может сначала быть `null`. |
| 4. Сменить заголовок на том же сайте | `metadata_updated`. При неизменных hostname и заголовке повторного события нет. |
| 5. Открыть сайт в фоновой вкладке | Активный снимок не меняется. |
| 6. Переключиться между двумя обычными окнами | В снимке меняется `windowId` и появляется активная вкладка нового окна. |
| 7. Уйти в VS Code через Cmd+Tab и вернуться | При сигнале потери фокуса — `activity_stopped`. При возврате — новый снимок, даже если вкладка та же. |
| 8. Свернуть и развернуть окно | Контекст переходит на другое сфокусированное окно либо становится неактивным. После возврата читается заново. |
| 9. Закрыть активную вкладку | Снимок относится к новой активной вкладке либо контекст временно недоступен. |
| 10. Закрыть последнее окно | Неактивное состояние. Chrome на Mac может продолжить работу. Для просмотра при необходимости снова откройте окно и DevTools. |
| 11. Открыть `chrome://settings/` или пустую вкладку | `state_unavailable` с `unsupported-url` или `missing-url`. Старого снимка в событии нет. |
| 12. Перейти в инкогнито | Для недоступного окна Chrome может дать `WINDOW_ID_NONE`. Снимка приватной вкладки нет. |
| 13. Нажать **Обновить** на карточке DayTrace | Новый worker получает `state_sync`. Подробности снова включаются кликом. |
| 14. Закрыть DevTools, дождаться простоя worker и переключить вкладку | Worker пробуждается и делает свежий `state_sync`. Снова откройте консоль. Если раннее сообщение уже недоступно, клик запросит свежую синхронизацию. |
| 15. Завершить Chrome через Cmd+Q и открыть заново | Состояние читается заново. Завершающее событие перед выходом не гарантировано. |

Отдельное окно DevTools может перехватить фокус. Для проверки Spaces, Mission
Control и полноэкранного режима сравните, какие сигналы фактически отдаёт Chrome.
Сам браузерный API не сообщает, какое приложение macOS получило фокус.

## Снимок и события Chrome

`getActiveTabInfo()` вызывает `chrome.windows.getLastFocused()` и проверяет, что
окно сфокусировано, имеет ID, относится к типу `normal`, не свёрнуто и не в инкогнито.
`chrome.tabs.query({ active: true, windowId })` ограничивает поиск этим окном.
Перед возвратом снимка `tabs.get()` заново читает вкладку, а `windows.get()`
сверяет окно. Если Chrome показывает, что вкладка переместилась или потеряла
активность, снимок отбрасывается. `windows.getAll()` при отказе `getLastFocused()`
помогает отличить отсутствие окон от технической ошибки.

| Событие и аргументы | Как используется |
|---|---|
| `tabs.onActivated({ tabId, windowId })` | Смена активной вкладки внутри окна. URL может появиться позже. Снимок перечитывается по фактическому фокусу. |
| `tabs.onUpdated(tabId, changeInfo, tab)` | Перечитываются изменения URL, заголовка и статуса загрузки у активных неприватных вкладок. В другом окне вкладка тоже может иметь `active: true`. Решение о фокусе всё равно принимает чтение окна. |
| `tabs.onCreated(tab)` | Чтение требуется для активной новой вкладки. Для фоновой не требуется. Метаданные при создании могут отсутствовать. |
| `tabs.onRemoved(tabId, { windowId, isWindowClosing })` | Чтение нового снимка, включая закрытие вкладок при закрытии окна. Порядок с активацией следующей вкладки не предполагается. |
| `tabs.onDetached(tabId, { oldWindowId, oldPosition })`, `onAttached(tabId, { newWindowId, newPosition })` | Перечитать контекст после перемещения. Возможны события фоновых вкладок и временный разрыв между окнами. |
| `tabs.onReplaced(addedTabId, removedTabId)` | Проверить действительный ID после замены, например при prerender. |
| `windows.onFocusChanged(windowId)` | `WINDOW_ID_NONE` сразу делает контекст неактивным и инвалидирует запросы. При другом ID читается текущее состояние Chrome. |
| `windows.onCreated(window)`, `onRemoved(windowId)` | Перечитать снимок. Созданное окно может ещё не получить фокус или вкладку. Закрытое окно может быть фоновым. |
| `runtime.onStartup()`, `onInstalled(details)` | Перечитать состояние при запуске профиля, установке или обновлении. На каждое пробуждение worker действует отдельная инициализация. |

Для событий, которые могут относиться к фоновому окну, повторное чтение безопаснее
подстановки ID из события. Неизменный снимок подавляется сравнением состояния.
[Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs) ·
[Windows API](https://developer.chrome.com/docs/extensions/reference/api/windows) ·
[Runtime API](https://developer.chrome.com/docs/extensions/reference/api/runtime).

`TabInfo` содержит только `tabId`, `windowId`, `title`, `domain` и `occurredAtUtc`.
Для `https://docs.example.com:8443/notes?draft=1#part` доменом будет
`docs.example.com`: стандартный `URL.hostname` сохраняет поддомены и исключает
порт, учётные данные, путь, параметры и фрагмент. Принимаются только HTTP и HTTPS.
Служебные схемы и некорректные URL дают `unsupported-url`. Пустой или отсутствующий
URL даёт `missing-url`. Пустой или отсутствующий заголовок становится `null`.
Пробелы по краям заголовка удаляются, Unicode сохраняется. Если заголовок содержит
исходный URL целиком, он заменяется на `null` для защиты от вывода полного адреса.

При ожидающей навигации на другой hostname прежний сайт перестаёт быть текущим.
Пока новый документ загружается, новому контексту не достаётся заголовок старого.
При том же ID вкладки, окна и hostname до конца загрузки можно оставить последний
подтверждённый заголовок. Это исключает лишние события при переходе внутри сайта.

## Состояние и внутренние события

`active` содержит `TabInfo`. `inactive` означает отсутствие подходящего фокуса
или окна. `unavailable` описывает служебную страницу, недостающие метаданные,
неподходящее окно или инкогнито. `unknown` обозначает инициализацию или ошибку API.
Три состояния без активности содержат причину и не несут старую вкладку.

| Переход | Событие |
|---|---|
| Первое чтение, явная синхронизация или восстановление после ошибки | `state_sync` |
| `inactive` / `unavailable` → `active` | `activity_started` |
| `active` → `active`, изменился ID вкладки, окна или hostname | `activity_changed` |
| `active` → `active`, изменился только заголовок | `metadata_updated` |
| Переход в `inactive` | `activity_stopped` |
| Переход в `unavailable` или `unknown` при сбое | `state_unavailable` |
| Идентичный контекст или повторная потеря фокуса | Без события |

Дедупликация сравнивает статус, данные вкладки или причину. Время не участвует в
сравнении. Уход из Chrome и возврат на ту же вкладку остаются двумя переходами.
Каждое обновление повышает номер запроса. Когда B завершается раньше A, поздний
ответ A не проходит проверку номера. Одновременно выполняется максимум два чтения,
а при всплеске событий ожидает только один запрос последнего состояния.

Подписки регистрируются синхронно. После запуска worker заново читает Chrome
и формирует `state_sync`. Состояние вкладки и флаг диагностики хранятся в памяти
worker. `storage.session` содержит только счётчик и параметры повторного
подключения, чтобы worker мог восстановить alarm и паузу после пробуждения.
Открытые DevTools могут удерживать worker активным. [Жизненный цикл MV3](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle) ·
[События MV3](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/events) ·
[Storage API](https://developer.chrome.com/docs/extensions/reference/api/storage).

## Native Messaging

`publishActivityEvent` передаёт `ActivityEvent` в транспорт. Одно подключение
`connectNative` обслуживает серию событий. После `hello_ack` транспорт вызывает
`tracker.sync()`. Свежий снимок уходит первым, а следующие события ждут его ACK.
События преобразуются в `browser.context` v1 и сохраняют `occurredAtUtc`.
Промежуточные состояния во время обрыва могут теряться. [Контракт v1](../docs/chrome-extension/integration-contract.md#реализованный-протокол-v1).

| Команда | Каталог для Chrome | Native Host |
|---|---|---|
| `npm run build:dev` | `extension/dist/` | `com.daytrace.browser_host.dev` |
| `npm run build:prod` | `extension/dist-prod/` | `com.daytrace.browser_host` |

`npm run build` и `npm run dev` по умолчанию сохраняют development-путь.
Они также сохраняют прежний параметр `DAYTRACE_NATIVE_HOST`. Например,
`DAYTRACE_NATIVE_HOST=disabled npm run build` временно отключает транспорт
после обновления расширения. Обе явные сборки выбирают режим и имя из своих
шаблонов, независимо от этого параметра. При несовпадении `hello_ack.mode`
передача снимков блокируется. Production использует только production Host.
Chrome может назначить разный ID двум каталогам. Для обычной работы используйте
одну сборку в профиле. [Проверка Host на macOS](../tools/native-host-macos/README.md) ·
[Реестр Windows и проверка Desktop](../docs/chrome-extension/integration-windows.md).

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

Manifest запрашивает `tabs` для снимков Chrome API, `nativeMessaging` для
локального Port, `alarms` для пробуждения при повторной попытке и `storage`
для параметров восстановления в памяти Chrome. Инкогнито отключено через
`incognito: "not_allowed"`, код также проверяет флаги окна и вкладки.
Расширение отправляет заголовок и hostname только разрешённому локальному Host.
История отсутствует, полный URL в снимок не входит. Стандартная диагностика
показывает тип события и код состояния. Не копируйте личные заголовки в отчёты.
[Разрешения Chrome](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions).

См. [окружение и план проверок на macOS](../docs/chrome-extension/development-macos.md)
и [архитектуру интеграции](../docs/chrome-extension/integration-contract.md).
