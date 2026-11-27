# Архитектура и протокол DayTrace для Chrome

Фаза №5 реализовала протокол v1 между Chrome и тестовым Host на macOS. Фаза №6
проверяет этот контракт, готовит production-сборку и уточняет требования к C#.
Разделы про BrowserHost, Desktop и Windows описывают предложенную интеграцию. Ниже сохранён
снимок аудита фазы №1 от 2026-11-27 на базе `adbee87`.
[Разработка и проверки на macOS](development-macos.md).

## Снимок репозитория на момент фазы №1

Пути в таблице отсчитываются от корня репозитория.

| Компонент и подтверждение | Реализовано | Запланировано, но отсутствует |
|---|---|---|
| `README.md` | Описание каркаса и целей | Сбор активности, история, idle/lock/pause, исключения и AI |
| `src/DayTrace.Desktop/DayTrace.Desktop.csproj` | WPF `WinExe`, `net8.0-windows`; ссылки на Core, Windows, Storage | Соединение работающих подсистем |
| `src/DayTrace.Desktop/MainWindow.xaml` и `.xaml.cs`, `App.xaml` и `.xaml.cs` | Статическое окно «История дня», запуск окна | Управление историей и настройками |
| `src/DayTrace.Core/DayTrace.Core.csproj`, `ActivityInterval.cs` | Библиотека `net8.0`, record с `StartUtc`, `EndUtc`, `ProcessName`, `WindowTitle`, `TabTitle` | Сервисы интервалов, дедупликация, DTO браузера, правила фокуса |
| `src/DayTrace.Windows/DayTrace.Windows.csproj` | Проект `net8.0-windows`, ссылка на Core | Windows API, сборщик активного процесса/окна, idle и lock |
| `src/DayTrace.Storage/DayTrace.Storage.csproj`, `schema.sql` | Библиотека `net8.0`, ссылка на Core; SQL-таблица `activity_interval` и индекс | Драйвер SQLite, подключение, запись и чтение БД |
| `src/DayTrace.BrowserHost/.gitkeep` | Только каталог | `.csproj`, executable, Native Messaging, IPC |
| `extension/README.md`, `extension/src/.gitkeep`, `extension/public/.gitkeep` | Места для будущих исходников и ресурсов | manifest, TypeScript, Chrome API, сборка и зависимости |
| `scripts/.gitkeep`, `docs/design/.gitkeep` | Только каталоги | Регистрация host и макеты |
| `tests/fixtures/demo.csv` | Вымышленные интервалы в CSV | Test runner, автоматический импорт и тестовые проекты |
| `.github/workflows/build.yml` | Windows build Desktop, SDK `8.0.x` | Проверки TS и интеграции |
| `.gitignore` | Исключает `bin/`, `obj/`, `node_modules/`, `dist/`, БД и `.env` | Дополнения для этой фазы не требуются |

Не найдены `.sln`/`.slnx`, `global.json`, общие настройки SDK, NuGet-пакеты,
`package.json`, lock-файлы, tsconfig, `manifest.json`, браузерные DTO и IPC.
Нет кода создания интервалов или обработки потери фокуса; защиту от двойного
учёта ещё предстоит реализовать. Схема SQLite существует, но работающего хранения нет.

Фактическое дерево после подготовки (пустые каталоги сохранены через `.gitkeep`):

```text
README.md
.gitignore
.github/workflows/build.yml              # Windows CI, не менять в фазе №1
extension/                              # зона Chrome Extension
  README.md
  src/.gitkeep
  public/.gitkeep
docs/
  design/.gitkeep                        # не относится к расширению
  chrome-extension/
    development-macos.md
    integration-contract.md
src/
  DayTrace.Core/
    DayTrace.Core.csproj
    ActivityInterval.cs                  # существующая модель, не DTO браузера
  DayTrace.Windows/DayTrace.Windows.csproj
  DayTrace.Storage/
    DayTrace.Storage.csproj
    schema.sql
  DayTrace.Desktop/
    DayTrace.Desktop.csproj
    App.xaml
    App.xaml.cs
    MainWindow.xaml
    MainWindow.xaml.cs
    Views/.gitkeep
    ViewModels/.gitkeep
  DayTrace.BrowserHost/.gitkeep           # будущая зона интеграции
scripts/.gitkeep                         # будущая регистрация host
tests/fixtures/
  .gitkeep
  demo.csv
```

В фазе №1 меняются только документация и ссылки из `extension/README.md`.
Desktop, Windows, Core, Storage, fixtures и CI не трогаем.
Будущие изменения общих DTO, Core, BrowserHost и регистрации согласуются с командой.

## Предлагаемое разделение ответственности

```text
Chrome Extension (TypeScript, MV3)
  -> Native Messaging (stdin/stdout)
  -> DayTrace.BrowserHost (будущий отдельный процесс)
  -> локальный IPC к работающему Desktop
  -> DayTrace.Core (единственный владелец интервалов)
  -> DayTrace.Storage (будущая запись SQLite)

DayTrace.Windows (будущий системный сборщик) -> DayTrace.Core
DayTrace.Desktop (WPF) -> соединение компонентов и UI
```

Это соответствует намерению из корневого README, но стрелки пока не реализованы.
Ссылки на Core из другого процесса недостаточно: загруженная в BrowserHost библиотека
не разделяет состояние Core в Desktop. Для Windows предлагается локальный Named Pipe
с доступом текущего пользователя; конкретный IPC ещё нужно согласовать и реализовать.
Host не должен создавать отдельную систему учёта времени или писать интервалы напрямую.

Расширение наблюдает только браузер, нормализует метаданные и отправляет состояние.
Host проверяет framing, версию, поля, размеры, origin и передаёт сообщение Desktop;
не запускает WPF автоматически при каждом подключении. Core объединяет браузерный
контекст с системной активностью, pause/idle/lock, начинает и завершает интервалы.
Storage хранит уже принятые Core данные. Все события остаются локальными.

## Структура TypeScript

В фазе №2 добавлены `extension/src/service-worker.ts` с диагностическими
подписками, `extension/public/manifest.json` и локальная конфигурация npm и `tsc`.
В фазе №3 `src/active-tab.ts` получает разовый снимок, а `src/context.ts`
нормализует данные и определяет `TabInfo`. Тесты лежат в `extension/tests/`.
Внутренний `TabInfo` использует `occurredAtUtc` из черновика. Для успешного
снимка ему нужен HTTP(S) hostname. Отсутствие контекста представлено отдельным
результатом `unavailable`. Параметры v1 определены ниже в разделе протокола.

В фазе №4 `src/browser-events.ts` передаёт сигналы вкладок и окон в
`src/activity-tracker.ts`. Трекер публикует `ActivityEvent` со свежим состоянием.
В фазе №5 `src/service-worker.ts` передаёт эти события транспорту. Транспорт
вызывает `tracker.sync()` после рукопожатия. Трекер перечитывает Chrome, применяет
проверку ревизий и публикует `state_sync`. Протокол преобразует внутренние события
в полные снимки `browser.context`. [Дерево исходников](../../extension/README.md).

## Chrome API

Все перечисленные API доступны из Manifest V3 Service Worker.
Ссылки ведут на официальную документацию. Список реализованных подписок фазы №4
и аргументы событий описаны в [README расширения](../../extension/README.md#снимок-и-события-chrome).

| API | Назначение, события и ограничения | Permissions |
|---|---|---|
| [`chrome.tabs`](https://developer.chrome.com/docs/extensions/reference/api/tabs) | `query/get` — текущая вкладка; `onActivated` — смена активной вкладки в окне, URL может ещё отсутствовать; `onUpdated` — изменения `url/title`; `onRemoved` — закрытие, включая `isWindowClosing`. Активация в фоне не доказывает фокус Chrome. | Сами подписки не требуют `tabs`; для автоматического доступа к метаданным произвольных вкладок выбрать `tabs`. |
| [`chrome.windows`](https://developer.chrome.com/docs/extensions/reference/api/windows) | `onFocusChanged` сообщает ID окна либо `WINDOW_ID_NONE`; `onRemoved` — закрытие; `onCreated` — новое окно. `getAll/get` позволяют сверить `focused`, `type`, `state`. В worker «current window» может означать последнее активное, а не сфокусированное окно. | Отдельного permission `windows` нет; метаданные вложенных tabs требуют соответствующего доступа. |
| [`chrome.runtime`](https://developer.chrome.com/docs/extensions/reference/api/runtime) | `onStartup` относится к запуску профиля, не каждому пробуждению worker; `onInstalled` нужен для установки/обновления. `connectNative` возвращает Port с `onMessage/onDisconnect`. Проверять Promise rejection или `runtime.lastError` в callback. | Для Native Messaging — `nativeMessaging`, для обычных lifecycle-событий отдельного разрешения нет. |
| [`chrome.storage`](https://developer.chrome.com/docs/extensions/reference/api/storage) | `session` хранит параметры восстановления между запусками worker. `session` очищается при перезапуске браузера, reload/update/disable расширения. `onChanged` доступен, но отдельная подписка пока не нужна. Операции асинхронны, есть квоты; `localStorage` в worker отсутствует. | `storage`; `unlimitedStorage` не требуется. Не использовать `sync` для активности. |

`activeTab` даёт временный доступ после действия пользователя и не подходит для
автоматического наблюдения. Host permissions дают доступ к соответствующим сайтам,
но для метаданных без content scripts достаточно `tabs`; `<all_urls>` не запрашивать.
См. [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)
и [разрешения tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs#permissions).
Фаза №5 добавляет `nativeMessaging` для Port, `alarms` для восстановления
и `storage` для сохранения служебного backoff между запусками worker.
`history`, `cookies`, `scripting`, `webRequest` и доступ к содержимому страниц не нужны.

### Фокус и несколько окон

Не пытаться определить имя активного приложения ОС из Chrome API. `WINDOW_ID_NONE`
означает отсутствие фокуса окон Chrome; это не API системного foreground-процесса.
Основной источник системного фокуса — будущий `DayTrace.Windows`.
См. [onFocusChanged](https://developer.chrome.com/docs/extensions/reference/api/windows#event-onFocusChanged).

Правила фазы №4:

- Смена вкладки: заново получить снимок только сфокусированного допустимого окна;
  события фоновых вкладок не переключают текущую активность.
- Смена окна Chrome: перечитать активную вкладку нового окна, даже если `onActivated`
  не приходил. Не использовать один лишь запрос `active: true` по всем окнам.
- Потеря фокуса: опубликовать внутреннее неактивное состояние без старых title/domain.
- Сворачивание: проверять фокус и `state`; минимизированное окно не считается активным.
- Новое окно: дождаться доступных ID и контекста, повторно сверить фокус.
- Закрытие вкладки/окна: перечитать состояние; каскад `onRemoved` не должен создавать
  несколько завершений одного интервала. Не обращаться к уже удалённой вкладке.
- Нет окна или фокуса: `inactive`. Неподходящее окно, приватная вкладка и
  недоступные метаданные: `unavailable`. Ошибка API: `unknown`.
- `onAttached/onDetached` и `onReplaced` запускают новое чтение без отдельных
  событий протокола.
- Асинхронные ответы проверяются по ревизии. Два чтения могут идти параллельно,
  а вместо очереди копится лишь сигнал перечитать последнее состояние.
- Отсутствие URL/title, служебные страницы и закрытие между `query` и `get` — ожидаемые
  ситуации; не завершать worker необработанным исключением.
- Переключения macOS Spaces, полноэкранные окна и Linux-переходы с промежуточным
  `WINDOW_ID_NONE` требуют реальных проверок, а не предположения о порядке событий.

### Жизненный цикл MV3

Обычно worker останавливается после 30 секунд бездействия; глобальные переменные
теряются. `onStartup` не заменяет восстановление при каждом запуске worker.
Native port, открытый через `connectNative`, удерживает worker начиная с Chrome 105,
но при обрыве эта опора исчезает. Не строить корректность на вечной жизни процесса
или `setInterval`. См. [lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).

Состояние вкладки и флаг подробной диагностики живут в памяти worker.
Подписки регистрируются синхронно. При запуске worker трекер читает Chrome заново.
Транспорт проверяет alarm и служебный backoff в `storage.session`. Сам Port,
снимки и очередь событий в хранилище Chrome не попадают. Нижний порог Chrome 120
поддерживает базовую задержку alarm 30 секунд. Alarm может запаздывать и выполняется
после пробуждения устройства. [События Service Worker](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/events) ·
[Alarms API](https://developer.chrome.com/docs/extensions/reference/api/alarms).

## Конфиденциальность и нормализация

Собираем только контекст активной вкладки, технические ID и время наблюдения.
URL нужен временно для разбора стандартным `URL`; не сохранять и не передавать полный
URL, path, query, fragment, credentials или favicon. Для `http/https` передавать
`URL.hostname` в нижнем регистре: поддомен сохраняется, порт не включается.
Это hostname, а не eTLD+1; отдельная библиотека Public Suffix сейчас не нужна.
Некорректная строка, отсутствующий URL и служебные схемы
дают `domain: null`, `title: null` в сообщениях протокола. Внутренняя операция фазы №3 в этих случаях
возвращает `unavailable` без метаданных. В фазе №4 контроллер оборачивает этот
результат во внутреннее событие и очищает текущий контекст.
Для IPv4/IPv6/IDN фиксировать поведение стандартного URL тестами, не парсить вручную.

В фазе №3 включено `incognito: not_allowed` в manifest и проверяются флаги окна
и вкладки:
[официальные режимы incognito](https://developer.chrome.com/docs/extensions/reference/manifest/incognito).
Не собирать историю, cookies, ввод, формы, пароли или текст страницы.
Заголовок сам по себе может содержать личную информацию: ограничение длины
не делает его обезличенным. Согласовать исключения сайтов и политику заголовков.
Логи транспорта содержат коды ошибок и ID, без title/domain и исходного URL.

## Реализованный протокол v1

Обмен идёт по одному `chrome.runtime.Port` для каждого соединения. Chrome
запускает Host как отдельный процесс. Development-сборка `build:dev` использует
`com.daytrace.browser_host.dev` и папку `extension/dist/`. Production-сборка
`build:prod` использует `com.daytrace.browser_host` и `extension/dist-prod/`.
Имена берутся из соответствующих шаблонов регистрации. Обе сборки сверяют
`hello_ack.mode` с ожидаемым режимом и останавливаются при несовпадении до
отправки данных вкладки. Production обращается только к своему имени Host.
[Регистрация на Windows](integration-windows.md).

| Тип | Направление | Обязательные поля кроме `protocolVersion` и `type` |
|---|---|---|
| `hello` | Chrome → Host | `messageId`, `sessionId`, `extensionVersion` |
| `hello_ack` | Host → Chrome | `replyTo` равен ID hello, `hostVersion`, `mode` равен `development` или `production` |
| `browser.context` | Chrome → Host | `messageId`, `sessionId`, `sequence`, `eventType`, `occurredAtUtc`, `browserState`, `tabId`, `windowId`, `title`, `domain`, `continuity` |
| `ack` | Host → Chrome | `replyTo` равен ID снимка, `status` равен `accepted` |
| `error` | Host → Chrome | `replyTo` равен ID исходного сообщения или `null`, `code`, `retryable` |

Общий `protocolVersion` содержит целое `1`. Поля перечислены исчерпывающе.
Версии программ содержат от одного до четырёх числовых компонентов через точку
и занимают до 32 ASCII-символов. Несовпадение версии в ответе на ожидаемое
сообщение или коррелированный `unsupported_version` блокируют отправку.

| Поле снимка | Правило |
|---|---|
| `messageId` | Новый UUID v4 в нижнем регистре для каждого исходящего сообщения, включая hello |
| `sessionId` | UUID v4 одного экземпляра контроллера worker. При reconnect тот же, при новом worker новый |
| `sequence` | Целое от 1 до `Number.MAX_SAFE_INTEGER`. Увеличивается на каждом снимке, включая resync. В рамках сессии никогда не сбрасывается. Новый Host принимает любой положительный первый номер, затем проверяет строгое возрастание |
| `occurredAtUtc` | Момент наблюдения трекера. UTC с миллисекундами, формат `YYYY-MM-DDTHH:mm:ss.sssZ`, годы 0001–9999 |
| `eventType` | Тип исходного `ActivityEvent`, см. таблицу ниже |
| `browserState` | `focused`, `unfocused` или `unavailable`. Последнее также покрывает фазу инициализации и ошибку Chrome API |
| `tabId`, `windowId` | Неотрицательные безопасные целые при `focused`, иначе `null`. Chrome ID не являются Windows HWND |
| `domain` | Канонический HTTP(S) hostname из `URL.hostname`, до 253 символов. Поддерживаются IPv4, IPv6 в скобках и IDN в punycode. Для отсутствующего или неподходящего hostname передаётся `null` |
| `title` | До 512 Unicode code points, `null` для пустого заголовка, отсутствующего hostname или заголовка с распознанным URL. При `unfocused/unavailable` оба текстовых поля равны `null` |
| `continuity` | `resync` для `state_sync`, `continuous` для остальных наблюдений. Это признак последовательности снимков, точность системных интервалов определяется в Core |

| `eventType` | Допустимый `browserState` |
|---|---|
| `state_sync` | Любой из трёх |
| `activity_started`, `activity_changed`, `metadata_updated` | `focused` |
| `activity_stopped` | `unfocused` |
| `state_unavailable` | `unavailable` |

Полный пример с кириллицей и ответами на него можно воспроизвести через
[синтетическую сессию](../../contracts/native-messaging/fixtures/session.json)
и [тест процесса](../../tools/native-host-macos/tests/host.test.mjs).
Снимок в этой сессии выглядит так.

```json
{
  "protocolVersion": 1,
  "type": "browser.context",
  "messageId": "a0000000-0000-4000-8000-000000000002",
  "sessionId": "b0000000-0000-4000-8000-000000000001",
  "sequence": 1,
  "eventType": "state_sync",
  "occurredAtUtc": "2026-11-27T06:00:00.000Z",
  "browserState": "focused",
  "tabId": 42,
  "windowId": 7,
  "title": "Тестовая страница 😀 漢字",
  "domain": "example.com",
  "continuity": "resync"
}
```

### Framing и валидация

Каждый кадр содержит четырёхбайтовый беззнаковый размер тела в native byte
order, затем JSON в UTF-8. На Apple Silicon и Windows x64/ARM64 порядок little-endian,
младший байт идёт первым. В C# можно прочитать четыре байта циклом и использовать
`BinaryPrimitives.ReadUInt32LittleEndian` на этих платформах. Размер измеряется в
байтах UTF-8. DayTrace принимает максимум 16 КиБ тела в каждом направлении.
Пределы Chrome составляют 64 МиБ к Host и 1 МиБ к Chrome. В Windows открывать
stdin/stdout как бинарные потоки. [Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).

В stdin могут поступать части кадра или несколько кадров сразу. Чистый EOF
между кадрами завершает Host штатно. Нулевая или чрезмерная длина и EOF
посреди кадра завершают поток с ошибкой. Невалидный JSON или UTF-8 в полном
кадре получают `error` с `replyTo: null`, после чего Host может читать следующий
кадр. stdout предназначен для кадров, stderr для диагностики.

Установщик добавляет в `allowed_origins` один точный origin
`chrome-extension://<extension-id>/`. Chrome проверяет этот список, тестовый
процесс дополнительно сравнивает origin первого аргумента Chrome с регистрацией.
Манифест Host и манифест расширения — отдельные файлы. В Windows значение по
умолчанию ключа `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.daytrace.browser_host`
указывает на полный путь манифеста. Пользовательский путь macOS и команды установки
приведены в [руководстве Host](../../tools/native-host-macos/README.md).

### Сопоставление с System.Text.Json

Производственные DTO пока отсутствуют. Ниже указаны проверенные поля v1 и
предлагаемое представление в C#.

| Поле | TypeScript | JSON | Предлагаемое C# и совместимость |
|---|---|---|---|
| `protocolVersion`, `sequence` | `number` | Целое | `int` для версии v1 и `long` для sequence, с проверкой безопасного JS-диапазона. Расширение сериализует их десятичными целыми. |
| `type`, `eventType`, `browserState`, `continuity`, `status`, `mode`, `code` | Строковые литералы | Строка | `string` с точным списком значений. Не полагаться на автоматические имена C# enum. |
| `messageId`, `sessionId`, `replyTo` | `string`, у ошибки возможен `null` | Строка UUID v4 либо явный `null` у ошибки | `string`/`string?` с проверкой регистра и UUID v4 перед преобразованием в `Guid`. |
| `occurredAtUtc` | `string` | Строка UTC с `.fffZ` | Проверить точный формат, затем преобразовать в `DateTimeOffset` с нулевым смещением. При сериализации снимка сохранить исходную каноническую строку либо явно задать формат. |
| `tabId`, `windowId` | `number \| null` | Целое либо явный `null` | `long?` с проверкой 0…`Number.MAX_SAFE_INTEGER` и состояния снимка. |
| `title`, `domain` | `string \| null` | Непустая строка либо явный `null` | `string?` с теми же условиями, ограничениями hostname и Unicode. Для длины title использовать `EnumerateRunes()`. |
| `retryable`, версии программ | `boolean`, `string` | Boolean, строка | `bool`, `string` с проверкой формата версий. |
| `timestamp`, `payload`, `reason` | `reason` используется внутри трекера | Поля отсутствуют | Время передаётся как `occurredAtUtc`, поля снимка расположены в корне, причины заменены на `browserState`. |

Сопоставляйте имена через `JsonNamingPolicy.CamelCase` либо `JsonPropertyName`
и проверяйте регистр. Выбирайте DTO по `type`. Используйте `required` или
`JsonRequired` для всех перечисленных полей, включая nullable. Отсутствующее
поле и явный `null` имеют разные значения. `JsonUnmappedMemberHandling.Disallow`
доступен в .NET 8 для отклонения незнакомых полей. После десериализации
проверяйте значения и взаимосвязи полей. Для времени подходит
`DateTimeOffset.TryParseExact` с инвариантной культурой и форматом
`yyyy-MM-dd'T'HH:mm:ss.fff'Z'`, со стилями `AssumeUniversal | AdjustToUniversal`.
[Имена JSON](https://learn.microsoft.com/dotnet/standard/serialization/system-text-json/customize-properties) ·
[Обязательные свойства](https://learn.microsoft.com/dotnet/standard/serialization/system-text-json/required-properties) ·
[Незнакомые поля](https://learn.microsoft.com/dotnet/standard/serialization/system-text-json/missing-members).

### Handshake, ACK и восстановление

1. Chrome отправляет `hello` после открытия Port. Host сохраняет `sessionId`
   после успешной проверки и отвечает `hello_ack` с соответствующим `replyTo`.
   Для production предложено отвечать `hello_ack` после доступности IPC.
   Пока Desktop недоступен, Host может вернуть коррелированный `desktop_unavailable`.
2. Транспорт запрашивает свежее чтение через `tracker.sync()`. Первым снимком
   после каждого hello должен быть `state_sync`. Последующие события отправляются
   после подтверждения первого снимка с учётом правил очереди из пункта 4.
   На handshake, ожидание снимка и ACK отведено по 5 секунд.
3. Development ACK подтверждает проверку снимка тестовым Host. Для production
   предложено возвращать `accepted` после подтверждения от принимающего Desktop.
   Это подтверждение принятия наблюдения в текущий контекст. Сохранение в SQLite
   имеет свой жизненный цикл. Только текущий Port и ожидаемый `replyTo` подтверждают
   сообщение. Повторный или незнакомый ACK игнорируется. `postMessage` ставит
   данные на отправку.
4. В памяти максимум один неподтверждённый снимок и 16 следующих событий.
   Если очередь заполнена, транспорт сбрасывает её и после ACK запрашивает
   свежий resync. Если вкладка перестаёт быть доступной или Chrome теряет фокус,
   снимок без метаданных заменяет отложенную очередь и получает тип `state_sync`.
   При паузе очередь очищается, а неотправленные метаданные отбрасываются сразу.
   Уже отправленное сообщение отозвать нельзя. При обрыве очередь очищается.
   После reconnect отправляется новый снимок с новым ID. Промежуточная история
   может теряться.
5. Ошибки тестового Host получают `retryable: false`. Коды
   `invalid_message`, `unexpected_message`, `invalid_sequence`,
   `unsupported_version`, `invalid_json`, `invalid_utf8` описывают причину
   без исходных данных. Для production `desktop_unavailable` с `retryable: true`
   применим к ожидаемому `hello`, resync или обычному снимку. Расширение пишет
   технический код, закрывает Port и планирует попытку. При потере IPC в простое
   Host закрывает канал, и Desktop сбрасывает достоверность контекста.
   Некоррелированный error не подтверждает отправку, поэтому её срок истечёт.
6. При временном сбое используется один разовый alarm с backoff 30, 60, 120,
   240, 300 секунд и пределом шесть последовательных повторов. Отсутствующий
   или незапускаемый Host получает задержку от 120 секунд. ACK первого resync
   сбрасывает и задержку, и счётчик попыток. Forbidden,
   несовместимая версия, неверный режим Host и неповторяемая ошибка ставят транспорт
   на паузу. При старте worker проверяет служебный таймер и при необходимости
   воссоздаёт его. Явное обновление расширения сбрасывает паузу.
7. Рабочая логика опирается на наблюдения. Повторного воспроизведения
   неподтверждённой очереди и гарантий доставки каждого перехода нет.
   Тестовый Host проверяет монотонность последовательности в рамках своего Port.

### Время и интервалы

Существующая модель `ActivityInterval.cs` использует `DateTimeOffset StartUtc/EndUtc`.
`schema.sql` хранит `start_utc_ms/end_utc_ms` как Unix milliseconds, требует
`end_utc_ms > start_utc_ms`; fixture `demo.csv` содержит UTC ISO timestamps.
Wire-формат ISO UTC согласуется с моделью; преобразование в Unix milliseconds
происходит в будущем Storage, не в расширении. В модели пока нет domain и browser ID:
не добавлять их в существующий record без согласования использования и хранения.

Предложение: Core — единственный владелец общей временной шкалы.
Когда системный сборщик считает foreground-процесс Chrome активным, свежий
браузерный снимок уточняет его интервал; это не второй параллельный таймер.
Потеря фокуса/idle/lock/pause закрывают или меняют интервал по правилам Core.
При нескольких профилях Chrome Core должен выбирать один соответствующий источник,
а не суммировать длительности. Сопоставления Chrome windowId с HWND сейчас нет;
системная проверка и арбитраж нескольких профилей требуют согласованного решения.

Порядок внутри сессии определяется `sequence`, не только часами.
Core дополнительно фиксирует время приёма; скачки системных часов и поздние события
не должны создавать отрицательные или пересекающиеся интервалы. Между источниками
порядок задаёт Desktop, не несравнимые Chrome sequence.
Политику допустимого опоздания согласовать; неизвестный промежуток отмечать разрывом,
не восстанавливать непрерывное активное время по одному позднему снимку.
При запуске Core старый открытый интервал не продолжать автоматически.
При обрыве IPC/транспорта Core должен сбросить браузерное уточнение: системный сборщик
может продолжать общий интервал Chrome, но старый tab title нельзя считать актуальным
до нового снимка. Закрытие последнего окна или завершение Chrome не гарантирует
доставку последнего события; восстановление опирается также на системный сборщик
и состояние канала, а не на обязательное сообщение при завершении worker.

## Оставшиеся задачи интеграции

Согласовать стабильные Extension ID, IPC, production ACK и обработку системных
событий. Запуск production-цепочки зависит от C# BrowserHost, Desktop-приёмника
и системного сборщика. [Задачи и правила арбитража](integration-checklist.md) ·
[Сквозная проверка на Windows](integration-windows.md).
