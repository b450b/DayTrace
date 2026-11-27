# Тестовый Native Host DayTrace на macOS

Фаза №5 проверяет обмен между расширением и отдельным процессом Node.js.
Chrome открывает Native Messaging Port, запускает Host по зарегистрированному
манифесту и соединяет его стандартные потоки с расширением. Одно подключение
обслуживает несколько событий. Native Messaging использует локальные каналы
процесса. HTTP потребовал бы отдельный сервер и другой способ обнаружения клиента.
[Протокол DayTrace v1](../../docs/chrome-extension/integration-contract.md) ·
[Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).

Node.js 22+ уже нужен для сборки расширения. Host использует стандартные модули
и те же валидаторы v1 из `extension/dist/`. В stdin поступают байты от Chrome,
в stdout идут ответы, stderr принимает диагностику. Перед каждым JSON Chrome
ставит отдельную четырёхбайтовую длину в порядке байтов платформы. Например,
`😀` занимает 4 байта в UTF-8, хотя отображается одним символом. Host сначала
читает длину, проверяет предел 16 КиБ, затем разбирает всё тело. Обычный
`console.log()` в Host записал бы текст в stdout, и Chrome принял бы его первые
байты за длину следующего сообщения.

## Сборка и автоматическая проверка

Из корня репозитория выполните следующие команды. `npm ci` нужен при первой
установке зависимостей или изменении lock-файла.

```sh
cd extension
npm ci
npm run typecheck
npm test
npm run build
cd ..
node --test tools/native-host-macos/tests/*.test.mjs
/bin/sh -n tools/native-host-macos/install.sh
/bin/sh -n tools/native-host-macos/uninstall.sh
```

Тесты проверяют Unicode и framing, запускают реальный дочерний процесс,
читают его ответы из stdout и проверяют, что процесс выходит при EOF.
Тесты установки используют временный каталог. Дополнительно запускают
сгенерированный launcher с пустым `PATH`. Эти проверки запускаются без Chrome.

## Ручная проверка в Chrome

1. Соберите расширение и откройте `chrome://extensions/`. Включите **Режим разработчика**.
   Загрузите `extension/dist/` через **Загрузить распакованное расширение** или
   нажмите **Обновить** у существующего DayTrace. Разрешение `nativeMessaging`
   даёт расширению доступ к зарегистрированным локальным Host. Сам Host
   ограничивает доступ по ID расширения.
2. Скопируйте реальный ID DayTrace с карточки расширения. Его также возвращает
   `chrome.runtime.id` в консоли **Service Worker**. ID может измениться при
   загрузке расширения из другого каталога. Фиксированный ID требует
   командного решения о dev и production-установках.
3. Введите скопированный ID в терминале после перехода в каталог Host. Скрипт
   проверяет 32 символа от `a` до `p`. Регистрация создаёт только
   development-манифест и executable launcher в `NativeMessagingHosts/`.
   Папка создаётся при необходимости. Установщик использует имя из шаблона, а
   установленный launcher содержит абсолютные пути к Node.js и исходникам.
   Повтор команды обновляет собственную регистрацию, например при смене ID.

   ```sh
   cd tools/native-host-macos
   printf 'DayTrace Extension ID: '
   IFS= read -r daytrace_id
   ./install.sh "$daytrace_id"
   ```

   Для обычного Google Chrome стандартный каталог находится в
   `~/Library/Application Support/Google/Chrome`. Сверьте **Profile Path** в
   `chrome://version/`. Если он заканчивается на `Default` или `Profile 1`, для
   Host используйте корень user data, на один уровень выше. Chrome for Testing
   и Chromium используют свои корни. Для отдельного `--user-data-dir` передайте
   тот же каталог в `DAYTRACE_CHROME_USER_DATA_DIR` при установке и удалении.
   [Пути регистрации Chrome](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) ·
   [Поиск каталога в Chromium](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/common/chrome_paths.cc).

   ```sh
   export DAYTRACE_CHROME_USER_DATA_DIR="/absolute/path/to/your/chrome-user-data"
   ./install.sh "$daytrace_id"
   ```

   Чтобы явно выбрать интерпретатор, используйте
   `DAYTRACE_NODE=/opt/homebrew/bin/node ./install.sh "$daytrace_id"` при наличии
   Node по этому пути. После переноса репозитория удалите регистрацию из старого
   checkout и выполните установку из нового.

4. Проверьте манифест и launcher. В `allowed_origins` должна быть одна строка с
   тем же ID и завершающим `/`. Node.js читает JSON и извлекает путь для проверки
   прав выполнения.

   ```sh
   daytrace_registration="${DAYTRACE_CHROME_USER_DATA_DIR:-$HOME/Library/Application Support/Google/Chrome}/NativeMessagingHosts"
   daytrace_manifest="$daytrace_registration/com.daytrace.browser_host.dev.json"
   /bin/cat "$daytrace_manifest"
   daytrace_launcher="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).path' "$daytrace_manifest")"
   /bin/ls -l "$daytrace_launcher"
   test -x "$daytrace_launcher"
   ```

5. Нажмите **Обновить** у DayTrace, откройте консоль Service Worker и включите
   уровни **Info** и **Verbose** для технических ACK. После загрузки ожидаются
   `Connecting to native host`, `Native port created`, `Handshake completed`
   и `State synchronized`. Обновление сбрасывает восстановление после
   отсутствующего Host или несовместимой регистрации.
6. В обычном окне Chrome проверьте переключение вкладок, доменов и окон, изменение
   заголовка и уход фокуса. Используйте синтетические страницы, например
   `https://example.com/` и `https://example.org/`. Для проверки одного title
   можно в консоли страницы запланировать
   `setTimeout(() => { document.title = "Тест DayTrace 😀"; }, 3000)` и
   вернуть фокус этой странице. Ожидайте `Activity event acknowledged` с типом
   события. Учтите, что часть ранних сообщений появляется до открытия консоли.
   Отключите подробный режим кнопкой DayTrace, если он был включён для фазы №4.
7. Проверьте перезапуск. Команда ниже показывает кандидатов. Выберите только PID,
   чья полная команда содержит `host.mjs` из этого checkout, путь к своему
   development-манифесту и ожидаемый origin. Если однозначного PID нет,
   воспользуйтесь отключением и включением только DayTrace в Chrome.

   ```sh
   /usr/bin/pgrep -fl 'native-host-macos/host\.mjs'
   printf 'Проверяемый PID DayTrace: '
   IFS= read -r daytrace_pid
   /bin/ps -p "$daytrace_pid" -o pid=,command=
   ```

   После сверки выполните `/bin/kill -TERM "$daytrace_pid"`. Смените вкладку до
   соединения. Ожидайте `Native host disconnected`, `Reconnect scheduled`,
   затем `Handshake completed` и `State synchronized`. Первый повтор обычно
   запланирован не раньше чем через 30 секунд. Chrome может его задержать.
8. Для проверки отсутствующего Host выполните `./uninstall.sh` из каталога Host
   и нажмите **Обновить** у DayTrace. Старый процесс закрывается с Port.
   Ожидайте `Native host not found` и редкие попытки. Переключения вкладок всё
   ещё дают события трекера. Затем снова выполните `./install.sh "$daytrace_id"`
   и обновите расширение или дождитесь следующей запланированной попытки.
9. Проверьте worker с закрытыми DevTools. Удалите регистрацию, обновите DayTrace,
   закройте DevTools и дождитесь простоя свыше 30 секунд. После установки
   дождитесь alarm или события Chrome, затем откройте диагностику. Ожидайте
   новый процесс и свежий снимок. Активный native Port может удерживать worker,
   а открытые DevTools влияют на результат. Если требуется явная остановка,
   используйте **Stop** для worker DayTrace в `chrome://serviceworker-internals/`,
   когда этот экран доступен в вашей сборке. [Жизненный цикл Service Worker](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).
10. Завершите Chrome через **Command + Q**. Проверьте той же командой `pgrep`,
    что процесс этой регистрации завершился, затем снова запустите Chrome.
    Ожидайте новый hello и resync. Аварийное завершение не гарантирует доставку
    финального события.

Для временного отключения только Native Messaging выполните
`DAYTRACE_NATIVE_HOST=disabled npm run build` из `extension/` и обновите DayTrace.
Трекинг и прежняя диагностика продолжат работать. Обычная сборка с последующим
обновлением возвращает development-подключение. Чтобы полностью удалить
регистрацию, выполните `./uninstall.sh` для того же каталога данных Chrome.
Если скрипт был прерван во время установки и оставил служебную папку
`.com.daytrace.browser_host.dev.registration`, убедитесь, что установка больше
не выполняется, и удалите только эту папку с её временным файлом перед повтором.

## Типичные ошибки

| Сообщение или симптом | Что означает и что проверить |
|---|---|
| `Specified native messaging host not found` | Chrome не видит манифест или executable по его `path`. Сравните имя с `extension/dist/native-host-config.js`, проверьте корень user data через `chrome://version/`, затем JSON и `ls -l`. |
| `Access to the specified native messaging host is forbidden` | Не совпал origin либо действует политика Chrome. Сверьте ID, слэш и `chrome://policy/`, исправьте установку и обновите DayTrace. |
| `Failed to start native messaging host` | Chrome нашёл регистрацию, но запуск не удался. Проверьте права, `#!/bin/sh`, абсолютные пути и наличие файлов сборки. Переустановите launcher после обновления Node. |
| `Native host has exited` | Процесс завершился или был остановлен. Проверьте stderr, наличие исходников и `extension/dist/`. После штатного восстановления ожидается новый handshake. |
| `Error when communicating with the native messaging host` | Повреждён кадр или закрыт канал. Проверьте stderr, порядок байтов, размер UTF-8 и отладочный вывод. В stdout допустимы только framed-ответы. |
| `Incompatible native protocol version` | Версии v1 не совпадают. Проверьте исходники Host, сборку транспорта и адрес регистрации, затем обновите расширение. |
| `Native handshake timeout` | Host не ответил корректным hello_ack за 5 секунд. Проверьте executable, origin и доступность интерпретатора. |
| `Native ACK timeout` | Не получено подтверждение ожидаемого messageId за 5 секунд. Проверьте stderr и поля ответа. Следующий Port начнёт со свежего снимка. |
| `invalid_json`, `invalid_utf8` | Тело кадра принято, но не декодируется. Проверьте сериализацию JSON и строгий UTF-8 без BOM. |
| `Invalid frame size`, `Truncated frame at EOF` | Длина нулевая, превышает 16 КиБ, или поток закрыт внутри кадра. Проверьте четыре байта заголовка и фактическое число байтов тела. |
| `Node.js is missing or not executable` | Указанный путь не запускается. Выполните `command -v node` и `node --version`, затем задайте абсолютный `DAYTRACE_NODE` и повторите установку. |
| `Permission denied` при запуске скрипта или launcher | Проверьте `ls -l`. Для исходных `install.sh` и `uninstall.sh` восстановите права через `chmod +x install.sh uninstall.sh`, launcher пересоздайте установщиком. |

Для ошибок запуска Chrome можно закрыть и запустить из терминала с диагностикой.

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --enable-logging=stderr --log-level=1
```

Ищите префикс `[DayTrace Host]` и сообщения `native_messag` или `launch_context`.
Тестовый Host пишет технические коды в stderr и не сохраняет историю на диск.
[Диагностика Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#debug-native-messaging).
