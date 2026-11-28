# Архитектура Chrome Extension DayTrace

## Компоненты

```mermaid
flowchart LR
    API["Chrome Tabs / Windows API"] --> Events["browser-events.ts"]
    Events --> Tracker["activity-tracker.ts"]
    Tracker -->|"Запрос подтверждённого контекста"| Tab["active-tab.ts"]
    Tab <-->|"Окно и выбранная вкладка"| API
    Tab --> Normalize["context.ts"]
    Tracker -->|"BrowserActivityState / ActivityEvent"| Transport["native-messaging.ts"]
    Transport --> Protocol["native-protocol.ts"]
    Protocol <-->|"JSON, Native Port"| Host["Node.js dev Host"]
    Popup["popup.ts / popup-view.ts"] <-->|"Runtime Messaging"| Worker["service-worker.ts"]
    Worker -->|"Выбранная вкладка окна popup"| Tab
    Worker <-->|"Состояние и управление"| Tracker
    Worker <-->|"Статус и reconnect"| Transport
    Worker <-->|"Тема и пауза"| Preferences["user-preferences.ts / storage.local"]
```

- [manifest.json](../../extension/public/manifest.json) регистрирует Manifest V3
  с модульным worker, ресурсами popup и четырьмя разрешениями.
- [service-worker.ts](../../extension/src/service-worker.ts) создаёт один
  трекер и один транспорт, регистрирует слушатели, читает настройки и
  отвечает разрешённому документу popup через `popup-messages.ts`.
- [active-tab.ts](../../extension/src/active-tab.ts) проверяет окно и
  активную вкладку повторно. [context.ts](../../extension/src/context.ts)
  извлекает hostname, нормализует заголовок и формирует `TabInfo`.
- [activity-tracker.ts](../../extension/src/activity-tracker.ts) хранит
  `BrowserActivityState` и формирует `ActivityEvent` при реальном переходе.
- [native-messaging.ts](../../extension/src/native-messaging.ts) управляет Native
  Port, очередью, тайм-аутами и повторными попытками. [native-protocol.ts](../../extension/src/native-protocol.ts)
  определяет и проверяет сообщения v1.
- [popup.ts](../../extension/src/popup.ts) отображает снимки и передаёт
  команды worker. [popup-view.ts](../../extension/src/popup-view.ts)
  определяет подписи и состояния интерфейса.
- [user-preferences.ts](../../extension/src/user-preferences.ts) проверяет
  тему и флаг отслеживания. Worker пишет их в `chrome.storage.local`.
- [host.mjs](../../tools/native-host-macos/host.mjs) проверяет v1, origin и
  последовательность. Он читает stdin и отправляет ответы в stdout.
- Production-сборка выбирает отдельное имя Host. C# BrowserHost и IPC в
  Desktop остаются задачами команды. [Контракт v1](integration-contract.md)

## События и состояние

[Подписки browser-events.ts](../../extension/src/browser-events.ts) реагируют на
активацию, создание, обновление, закрытие, перемещение и замену вкладки, а
также на создание, закрытие и фокус окна. Обновления фоновых и приватных
вкладок пропускаются. Когда во втором окне вкладка также отмечена Chrome
как `active`, отслеживаемый контекст всё равно определяется фокусом окна.

1. После события переключения трекер запрашивает новое наблюдение.
   `getActiveTabInfo()` проверяет фокус обычного окна и фактическую активную
   вкладку до нормализации. `URL.hostname` сохраняет поддомен и оставляет
   за пределами снимка порт, путь, query и fragment.
2. Трекер сверяет ревизию запроса. Запоздалый результат отбрасывается.
   Одновременно возможны два чтения и одно ожидающее обновление. Поэтому
   несколько быстрых переходов могут объединиться. Неизменный контекст
   определяется по окну, вкладке, hostname и заголовку, без сравнения времени.
3. `active` несёт вкладку. `inactive` означает потерю фокуса, отсутствие
   окна или паузу. `unavailable` отражает служебную страницу, незавершённую
   навигацию и похожие случаи. `unknown` используется при инициализации
   или ошибке API. Переход с новым доменом или ID даёт `activity_changed`.
   Смена только заголовка даёт `metadata_updated`.
4. `WINDOW_ID_NONE` отменяет устаревшие запросы и снимает активность.
   Возврат фокуса приводит к свежему чтению. Chrome может обновить
   `focused` без события при переключении приложений macOS. Это наблюдалось
   в QA. Для системного учёта нужен источник foreground Windows, а при
   обрыве IPC принимающая сторона должна сбрасывать браузерный контекст.
   [Отчёт QA](testing-report.md) · [Chrome Windows API](https://developer.chrome.com/docs/extensions/reference/api/windows)

Чтение URL во время перехода на другой hostname возвращает временную
недоступность до подтверждения. Когда новый сайт ещё грузится, предыдущий
заголовок не отправляется как заголовок нового домена. При том же окне,
вкладке и hostname трекер может удержать последний подтверждённый заголовок
на время загрузки.

## Popup после исправления №6.2

Popup получает ID своего окна через `chrome.windows.getCurrent()` и просит
worker перечитать выбранную вкладку по этому ID. `getSelectedTabInfo()`
проверяет обычное неприватное окно и актуальность вкладки, при этом
подтверждённый фокус для отображения не обязателен. Выбранная вкладка может
отображаться с пометкой «Ожидание». Статус «Активно» требует совпадения окна,
вкладки и домена со снимком трекера.

Ответ учитывает ревизию вкладки, поколение подписки и состояние паузы.
Открытие панели само по себе не публикует Native Messaging события.
Отключение Host меняет только состояние соединения. [Руководство popup](popup-guide.md)

## Пауза и восстановление

При паузе worker останавливает трекер, инвалидирует чтения и отправляет
снимок без контекста при доступном канале. Уже отправленный кадр нельзя
отозвать. При возобновлении заново проверяются вкладка и фокус. При отказе
записи пауза применяется к текущему worker, а popup предлагает сохранить её
повторно. При запуске worker учитывает сохранённую паузу до чтения вкладок.

После `hello_ack` транспорт запрашивает свежий `state_sync`, а после ACK
обрабатывает последующие снимки. При обрыве старая очередь очищается.
Отложенный reconnect хранит технические параметры в `chrome.storage.session`.
Рабочий Native Port может удерживать worker, а при простое без Port Chrome
может завершить его. Слушатели регистрируются при выполнении модуля worker,
актуальные наблюдения при пробуждении получаются заново. [Жизненный цикл Service Worker](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
