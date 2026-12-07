# Интеграционный контракт DayTrace для Chrome

Протокол v1 используется тестовым Node.js Host на macOS и C# BrowserHost на Windows.
C# BrowserHost передаёт снимки приложению через локальный именованный канал Windows для текущего пользователя.
[Архитектура](architecture.md) · [Интеграция Windows](integration-windows.md)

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

Общий `protocolVersion` содержит целое `1`. Дополнительные поля отклоняются. Все перечисленные поля обязательны,
включая поля с допустимым JSON-значением null.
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

В `browser.context` передаются только перечисленные поля. Приёмник использует
hostname и заголовок как локальный контекст вкладки. Полный URL, учётные
данные, содержимое страницы и история отсутствуют. Снимки `unfocused`
и `unavailable` содержат `null` во всех четырёх полях вкладки.

### Примеры сообщений

**Запрос hello**

```json
{
  "protocolVersion": 1,
  "type": "hello",
  "messageId": "a0000000-0000-4000-8000-000000000001",
  "sessionId": "b0000000-0000-4000-8000-000000000001",
  "extensionVersion": "0.1.0"
}
```

**Ответ hello_ack**

```json
{
  "protocolVersion": 1,
  "type": "hello_ack",
  "replyTo": "a0000000-0000-4000-8000-000000000001",
  "hostVersion": "0.1.0",
  "mode": "development"
}
```

**Снимок browser.context**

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

**Ответ ack**

```json
{
  "protocolVersion": 1,
  "type": "ack",
  "replyTo": "a0000000-0000-4000-8000-000000000002",
  "status": "accepted"
}
```

**Ответ error**

```json
{
  "protocolVersion": 1,
  "type": "error",
  "replyTo": "a0000000-0000-4000-8000-000000000001",
  "code": "unsupported_version",
  "retryable": false
}
```

[Полная синтетическая сессия](../../contracts/native-messaging/fixtures/session.json) ·
[Отрицательные примеры](../../contracts/native-messaging/fixtures/rejected.json) ·
[Тест реального дочернего процесса](../../tools/native-host-macos/tests/host.test.mjs)

### Framing и валидация

Каждый кадр содержит четырёхбайтовый беззнаковый размер тела в native byte
order, затем JSON в UTF-8. На Apple Silicon и Windows x64/ARM64 порядок little-endian,
младший байт идёт первым. В C# можно прочитать четыре байта циклом и использовать
`BinaryPrimitives.ReadUInt32LittleEndian` на этих платформах. Размер измеряется в
байтах UTF-8. В контракте DayTrace предел 16 КиБ на тело в каждом направлении.
Расширение проверяет размер исходящего JSON. Тестовый Host проверяет размер
тела входящего и исходящего кадра. При чтении размер проверяется до выделения буфера.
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
приведены в [инструкции macOS](development-macos.md#установка-и-регистрация).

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
   На Windows Host сохраняет порт Chrome открытым и ждёт запуска Desktop.
   После подключения отвечает `hello_ack`. Если уже открытый канал оборвался
   во время передачи снимка, Host возвращает коррелированный `desktop_unavailable`.
2. Транспорт запрашивает свежее чтение через `tracker.sync()`. Первым снимком
   после каждого hello должен быть `state_sync`. Последующие события отправляются
   после подтверждения первого снимка с учётом правил очереди из пункта 4.
   На ожидание снимка и ACK отведено по 5 секунд. Тестовое рукопожатие также
   ограничено пятью секундами. На Windows время ожидания запуска Desktop не ограничено.
3. Development ACK подтверждает проверку снимка тестовым Host. Production
   возвращает `accepted` после подтверждения от Desktop.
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
6. После отключения подключённого Windows Host первая попытка происходит через секунду, если worker остаётся активным.
   Если Desktop ещё закрыт, новый Host ждёт запуска на открытом порту Chrome.
   Для старых версий Host, которые сразу возвращают `desktop_unavailable`, есть повтор каждые 30 секунд.
   Для прочих временных сбоев используется один разовый alarm с задержкой от 30
   до 300 секунд и пределом шесть последовательных повторов. Отсутствующий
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
`schema.sql` хранит `start_utc_ms/end_utc_ms` как Unix milliseconds и требует
`end_utc_ms > start_utc_ms`. Storage преобразует время интервалов в Unix milliseconds
и хранит заголовок и домен. Идентификаторы вкладок и окон используются в памяти.

Предложение: Core — единственный владелец общей временной шкалы.
Когда системный сборщик считает foreground-процесс Chrome активным, свежий
браузерный снимок уточняет интервал на той же шкале.
Потеря фокуса/idle/lock/pause закрывают или меняют интервал по правилам Core.
При нескольких профилях Chrome Core должен выбирать один соответствующий источник,
для учёта длительности. Сопоставления Chrome windowId с HWND сейчас нет.
Системная проверка и арбитраж нескольких профилей требуют согласованного решения.

Порядок внутри сессии определяется `sequence`, не только часами.
Core дополнительно фиксирует время приёма. Скачки системных часов и поздние события
не должны создавать отрицательные или пересекающиеся интервалы. Между источниками
порядок задаёт Desktop, не несравнимые Chrome sequence.
Команда согласует политику допустимого опоздания. Неизвестный промежуток
отмечается разрывом. Для восстановления нужен новый подтверждённый снимок.
При запуске Core старый открытый интервал не продолжать автоматически.
При обрыве IPC/транспорта Core должен сбросить браузерное уточнение: системный сборщик
может продолжать общий интервал Chrome, но старый tab title нельзя считать актуальным
до нового снимка. Закрытие последнего окна или завершение Chrome не гарантирует
доставку последнего события. Восстановление опирается также на системный сборщик
и состояние канала, а не на обязательное сообщение при завершении worker.

См. [сквозную проверку на Windows](integration-windows.md#проверка).
