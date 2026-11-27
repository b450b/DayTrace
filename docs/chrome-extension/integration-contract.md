# Chrome Extension: архитектура и черновой контракт интеграции

Фаза №1, аудит 2026-11-27 на базе `adbee87`. Это предложение для согласования,
не реализованный протокол. Окружение и порядок будущих проверок:
[разработка на macOS](development-macos.md).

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
результатом `unavailable`. Это не меняет допустимые состояния и nullable-поля
будущего протокола v1.

В фазе №4 `src/browser-events.ts` передаёт сигналы вкладок и окон в
`src/activity-tracker.ts`. Контроллер публикует внутренние `ActivityEvent`
со свежим состоянием. В фазе №5 подключить преобразование внутреннего события
в `browser.context` к `publishActivityEvent` в `src/service-worker.ts`.
После восстановления соединения вызвать `tracker.sync()`. Это новое чтение
Chrome с семантикой `state_sync`, которая соответствует `continuity: resync`
в черновике. Формат событий v1 и правила ACK, retention и выбора источника
согласуются отдельно. Транспорт пока отсутствует.
Актуальное дерево и команды находятся в [README расширения](../../extension/README.md).

## Chrome API

Все перечисленные API доступны из Manifest V3 Service Worker.
Ссылки ведут на официальную документацию. Список реализованных подписок фазы №4
и аргументы событий описаны в [README расширения](../../extension/README.md#снимок-и-события-chrome).

| API | Назначение, события и ограничения | Permissions |
|---|---|---|
| [`chrome.tabs`](https://developer.chrome.com/docs/extensions/reference/api/tabs) | `query/get` — текущая вкладка; `onActivated` — смена активной вкладки в окне, URL может ещё отсутствовать; `onUpdated` — изменения `url/title`; `onRemoved` — закрытие, включая `isWindowClosing`. Активация в фоне не доказывает фокус Chrome. | Сами подписки не требуют `tabs`; для автоматического доступа к метаданным произвольных вкладок выбрать `tabs`. |
| [`chrome.windows`](https://developer.chrome.com/docs/extensions/reference/api/windows) | `onFocusChanged` сообщает ID окна либо `WINDOW_ID_NONE`; `onRemoved` — закрытие; `onCreated` — новое окно. `getAll/get` позволяют сверить `focused`, `type`, `state`. В worker «current window» может означать последнее активное, а не сфокусированное окно. | Отдельного permission `windows` нет; метаданные вложенных tabs требуют соответствующего доступа. |
| [`chrome.runtime`](https://developer.chrome.com/docs/extensions/reference/api/runtime) | `onStartup` относится к запуску профиля, не каждому пробуждению worker; `onInstalled` нужен для установки/обновления. `connectNative` возвращает Port с `onMessage/onDisconnect`. Проверять Promise rejection или `runtime.lastError` в callback. | Для Native Messaging — `nativeMessaging`, для обычных lifecycle-событий отдельного разрешения нет. |
| [`chrome.storage`](https://developer.chrome.com/docs/extensions/reference/api/storage) | `local` — сохраняемая очередь и ID источника; `session` — сессия браузера и временное состояние между запусками worker. `session` очищается при перезапуске браузера, reload/update/disable расширения. `onChanged` доступен, но отдельная подписка пока не нужна. Операции асинхронны, есть квоты; `localStorage` в worker отсутствует. | `storage`; `unlimitedStorage` не требуется. Не использовать `sync` для активности. |

`activeTab` даёт временный доступ после действия пользователя и не подходит для
автоматического наблюдения. Host permissions дают доступ к соответствующим сайтам,
но для метаданных без content scripts достаточно `tabs`; `<all_urls>` не запрашивать.
См. [activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)
и [разрешения tabs](https://developer.chrome.com/docs/extensions/reference/api/tabs#permissions).
В фазе №3 добавлен только `tabs`. Разрешения `storage` и `nativeMessaging`
относятся к будущему хранению состояния и транспорту.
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

В фазе №4 состояние и флаг подробной диагностики есть только в памяти. Подписки
регистрируются синхронно, а после каждого запуска worker новое чтение формирует
`state_sync`. Текущему этапу достаточно чтения Chrome: `storage.session`
не требуется. [Events in service workers](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/events).
При подключении транспорта хранение служебных данных и очередь рассматриваются отдельно.
Для повторов в отсутствие port понадобится `chrome.alarms`, если одного нового события
недостаточно: это решение будущей фазы транспорта, а не повод добавлять permission сейчас.
Предлагаемая минимальная версия Chrome — 120: она покрывает используемые возможности
и минимальный период alarms 30 секунд. Это выбор проекта для согласования, не созданный manifest.
Alarms могут задерживаться и не будят спящее устройство; наличие нужного alarm нужно
проверять при запуске worker. См. [alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms).

## Конфиденциальность и нормализация

Собираем только контекст активной вкладки, технические ID и время наблюдения.
URL нужен временно для разбора стандартным `URL`; не сохранять и не передавать полный
URL, path, query, fragment, credentials или favicon. Для `http/https` передавать
`URL.hostname` в нижнем регистре: поддомен сохраняется, порт не включается.
Это hostname, а не eTLD+1; отдельная библиотека Public Suffix сейчас не нужна.
Для будущего протокола некорректная строка, отсутствующий URL и служебные схемы
дают `domain: null`, `title: null`. Внутренняя операция фазы №3 в этих случаях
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

## Черновой контракт v1

Один тип `browser.context` передаёт полный снимок; нет отдельных wire-типов
«вкладка активирована», «title изменён», «фокус потерян» и «вкладка закрыта».
Все эти причины отражаются новым состоянием. Для синхронизации отправляется такой же
снимок с `continuity: resync`; отдельная команда синхронизации на старте не нужна.

Пример вымышленного события:

```json
{
  "protocolVersion": 1,
  "type": "browser.context",
  "eventId": "7d57b765-97eb-46ac-a74b-de3d0df66991",
  "sourceId": "d639e611-6638-45f2-b122-30a064db811d",
  "sessionId": "a07b4395-a24a-484e-9a1f-c206f7d063ae",
  "sequence": 1,
  "occurredAtUtc": "2026-11-27T06:00:00.000Z",
  "browserState": "focused",
  "tabId": 42,
  "windowId": 7,
  "title": "Example Domain",
  "domain": "example.com",
  "continuity": "resync"
}
```

| Поле | Предлагаемое правило |
|---|---|
| `protocolVersion` | Целое `1`; неподдерживаемую версию отклонить с диагностикой |
| `type` | Только `browser.context` для событий v1 |
| `eventId` | UUID события; при повторе сохранять тот же ID и payload |
| `sourceId` | Случайный UUID установки/профиля, сохраняемый локально; не fingerprint и не секрет |
| `sessionId` | UUID сессии наблюдения в `storage.session`; новый после потери session storage, неизменный при обычном перезапуске worker |
| `sequence` | Положительное безопасное целое JS, возрастает внутри `(sourceId, sessionId)`; serial processing и сохранение envelope до отправки |
| `occurredAtUtc` | UTC ISO 8601 с миллисекундами и `Z`, создаётся `Date.toISOString()`; время наблюдения, не точный системный момент переключения |
| `browserState` | `focused`, `unfocused` или `unavailable`; это состояние браузера, не доказательство активности пользователя ОС |
| `tabId`, `windowId` | Целые неотрицательные Chrome ID при `focused`; иначе оба `null`. Не являются Windows HWND; вне сессии не переиспользовать |
| `title`, `domain` | Строка либо явный `null`; не `undefined`, не отсутствующее поле. Пустой/неизвестный title нормализуется в `null` |
| `continuity` | `continuous` только при известной непрерывности доставки, `resync` после запуска, разрыва или потери части очереди |

Для `unfocused/unavailable` title/domain обязательно `null`; старые данные не повторять.
`focused` с допустимыми ID и `null`-метаданными разрешён: браузерный фокус известен,
контекст страницы недоступен. Host проверяет типы, enum, конечность и диапазон чисел,
формат UUID, время UTC, совместимость полей, размер UTF-8 и hostname без path/query/port.
TypeScript-типы не заменяют проверку JSON на границе C#.
Предлагаемые прикладные лимиты: title до 512 Unicode code points (обрезать при
нормализации), domain до 253 символов, весь JSON до 16 KiB. Это лимиты DayTrace,
не лимиты Chrome; в C# нельзя считать Unicode code points через один `string.Length`.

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

### Доставка, подтверждения и восстановление

Предложение для будущей фазы №5:

1. Все переходы обрабатывать последовательно. До `postMessage` сохранить envelope
   и очередь; не вычислять sequence независимо из конкурентных callbacks.
2. Использовать `connectNative` и один неподтверждённый event за раз.
   Дедупликация повторов — по `(sourceId, eventId)` в Core/приёмнике,
   с durable фиксацией принятого события или результата его применения.
3. Host пересылает ACK только после durable принятия Core либо durable локальной
   очередью с обязанностью последующей доставки. Получение host в память не означает успех.
   Повтор после потери ACK возвращает `duplicate` без повторного изменения интервала.
4. Если Desktop не запущен, host возвращает retryable ошибку. Chrome продолжает
   наблюдение; автоматический запуск UI не нужен. Обрыв port и timeout означают
   неизвестный результат, повторить тот же eventId после подключения.
5. Предварительный backoff: 1, 2, 4, 8, 16, затем максимум 30 секунд с jitter;
   устойчивое пробуждение через alarms и нужный permission реализовать только в фазе №5.
   Короткие задержки возможны лишь пока worker жив; после остановки использовать
   alarm с допустимой для Chrome задержкой, без обещания повтора ровно через секунду.
   Не выполнять горячий бесконечный reconnect в `onDisconnect`.
6. Очередь в `storage.local`: предварительно до 256 событий, до 1 MiB и возраст до
   15 минут. При переполнении/истечении удалять старые по явной политике и фиксировать
   разрыв; эти числа подлежат согласованию. Ошибки записи и квоты обрабатывать,
   невозможность сохранить не выдавать за гарантированную доставку.
7. После reconnect повторить неподтверждённые события по порядку, затем отправить
   новый актуальный снимок `resync`. При новой sessionId старые записи могут быть
   приняты только как исторические наблюдения; не применять их как текущее состояние.
   Снимок `resync` не разрешает начислить время за весь период отсутствия связи.
8. При пробуждении worker восстановить очередь и sessionId, сверить Chrome;
   при перезапуске Chrome/reload расширения создать новую сессию.
   После перезапуска host не терять durable дедупликацию в Desktop.
   Одинаковый снимок в непрерывной работе можно не отправлять повторно,
   но resync после разрыва обязателен даже при тех же title/domain.

Пример успешного ответа после приёма (тестовый host должен явно обозначаться как тестовый):

```json
{
  "protocolVersion": 1,
  "type": "ack",
  "eventId": "7d57b765-97eb-46ac-a74b-de3d0df66991",
  "status": "accepted"
}
```

`status` — `accepted` или `duplicate`; оба позволяют удалить запись очереди.
Ответ проверяется по версии, типу и ожидаемому eventId; `postMessage` сам по себе не ACK.
Предлагаемый ответ на ошибку:

```json
{
  "protocolVersion": 1,
  "type": "error",
  "eventId": "7d57b765-97eb-46ac-a74b-de3d0df66991",
  "code": "desktop_unavailable",
  "retryable": true
}
```

Неизвестная версия/невалидный payload — `retryable: false`, событие не повторять
бесконечно, отметить разрыв и диагностическую причину без содержимого страницы.
Для неразбираемого envelope eventId может быть `null`; нарушение framing требует
закрыть поток, а не пытаться читать JSON из произвольного смещения.
На обеих сторонах валидировать вход; ACK не из ожидаемого port не принимать.

### Native Messaging

По [официальной документации Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging):

- Формат — UTF-8 JSON с 4-байтовой длиной в native byte order перед каждым сообщением.
  Длина в байтах, не символах; на целевых Apple Silicon/Windows x64 это little-endian.
- stdin/stdout — только протокол; логи в stderr. Чтение может быть частичным;
  обрабатывать несколько кадров, неверную длину и EOF. На Windows нужен binary mode.
- Host → Chrome: максимум 1 MB; Chrome → host: 64 MiB. Прикладной предел DayTrace меньше.
- `connectNative` запускает отдельный процесс до уничтожения port;
  `sendNativeMessage` запускает процесс для каждого сообщения. Выбираем port.
- Host manifest: `name`, `description`, `path`, `type: stdio`, `allowed_origins`.
  Последнее — точные `chrome-extension://<extension-id>/`, без wildcard.
  Это отдельный файл от manifest расширения.
- Предлагаемое имя host: `com.daytrace.browser_host`, ещё не зарегистрировано.
  На Mac `path` абсолютный; Chrome передаёт caller origin host-процессу.
- macOS, пользователь Google Chrome:
  `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.daytrace.browser_host.json`.
- Windows: значение по умолчанию в
  `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.daytrace.browser_host`
  указывает на полный путь host manifest; возможна системная регистрация HKLM.

Extension ID загрузки разработчика нужно проверять в `chrome://extensions`.
При его изменении обновить `allowed_origins`; перед командной интеграцией согласовать
стабильный dev ID и отдельно production ID. Не хранить закрытые ключи в репозитории.
Manifest регистрации и executable launcher сейчас не создаются.

## Что согласовать с командой

1. JSON v1, имена полей, лимиты, политика title/исключений и минимальная версия Chrome.
2. Host name, dev/production Extension ID, регистрация и установка на Windows.
3. Локальный IPC BrowserHost → Desktop, пользовательские права и поведение без Desktop.
4. Durable ACK/дедупликация, место сохранения очереди, retention, backoff и признак разрыва.
5. Арбитраж системного и браузерного фокуса, несколько профилей/окон, late events,
   восстановление после сбоя и правила idle/lock/pause без двойного учёта.
6. Нужен ли domain в доменной модели/SQLite: сейчас такого поля нет.

Эти вопросы не блокируют создание изолированного расширения в фазе №2.
До настоящей интеграции фазы №5 нельзя считать предложенные правила реализованными
или обещать точность учёта времени и полную доставку при любых сбоях.
