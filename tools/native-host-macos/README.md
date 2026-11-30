# Тестовый Native Host DayTrace на macOS

Chrome запускает отдельный Node.js процесс по манифесту
`com.daytrace.browser_host.dev`. Процесс использует валидаторы v1 из
`extension/dist/`. Он читает бинарные кадры в stdin, отвечает в stdout
и пишет техническую диагностику в stderr.

| Файл | Назначение |
|---|---|
| `host.mjs` | Сверка origin, рукопожатие, проверка снимков и ACK. |
| `framing.mjs` | Чтение частей кадра, лимит 16 КиБ, разбор UTF-8 и JSON. |
| `manifest.template.json` | Исходное имя development Host и тип `stdio`. |
| `install.sh`, `uninstall.sh`, `register.mjs` | Подготовка launcher и управление своей регистрацией. |
| `tests/` | Тесты framing, дочернего процесса и регистрации во временном каталоге. |

[Сборка, манифест, установка и удаление](../../docs/chrome-extension/development-macos.md) ·
[Контракт v1](../../docs/chrome-extension/integration-contract.md)

## Ручная проверка в Chrome

После установки откройте **Service Worker** у DayTrace и включите уровни
**Info** и **Verbose**. Ожидаются `Handshake completed`, `State synchronized` и
`Activity event acknowledged` после смены вкладки. Для теста одного заголовка
выполните в DevTools синтетической страницы следующую команду и верните
фокус странице.

```js
setTimeout(() => { document.title = "Тест DayTrace 😀"; }, 3000)
```

Чтобы проверить reconnect, найдите только запущенный вами тестовый процесс.

```sh
/usr/bin/pgrep -fl 'native-host-macos/host\.mjs'
printf 'Проверяемый PID DayTrace: '
IFS= read -r daytrace_pid
/bin/ps -p "$daytrace_pid" -o pid=,command=
```

Перед `/bin/kill -TERM "$daytrace_pid"` сверяйте в команде путь к `host.mjs` из
своего checkout, путь к нужному development-манифесту и origin. Если
однозначного PID нет, перепроверьте режим и используйте кнопку
**Переподключиться**. После выхода процесса ожидаются `Native host disconnected`,
`Reconnect scheduled`, новый handshake и свежий снимок. Автоматическая
попытка может запаздывать. Завершение Chrome закрывает его дочерний Host.

Из корня DayTrace можно временно отключить транспорт командой ниже.
После неё нажмите **Обновить** у DayTrace. `build:dev` и новое обновление
возвращают development-подключение.

```sh
DAYTRACE_NATIVE_HOST=disabled npm --prefix extension run build
```

## Диагностика и тесты

Сначала соберите `build:dev`. Из корня запустите тесты процесса и регистрации.

```sh
node --test tools/native-host-macos/tests/*.test.mjs
```

При `Invalid frame size` и `Truncated frame at EOF` проверьте четыре байта
длины и остаток потока. Ошибки запуска ищите в stderr Chrome по префиксам
`[DayTrace Host]`, `native_messag` и `launch_context`. Если нужно запустить
Chrome с диагностикой из терминала, сначала закройте тестовый экземпляр.

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --enable-logging=stderr --log-level=1
```

[Решение проблем](../../docs/chrome-extension/troubleshooting.md) ·
[Диагностика Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#debug-native-messaging)
