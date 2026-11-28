# Разработка и установка DayTrace на macOS

Development-сборка проверяет цепочку Chrome → тестовый Node.js Host. Для
полной Windows-интеграции нужен C# BrowserHost и Desktop. Текущий WPF-проект
на macOS нативно не запускается.

## Подготовка

Нужны Git, обычный Google Chrome 120+, Node.js 22+ и совместимый npm. На
Apple Silicon `uname -m` должен показывать `arm64` в нативном терминале.
Проверьте наличие инструментов.

```sh
uname -m
sw_vers
git --version
node --version
node -p 'process.arch'
npm --version
command -v node
```

Работайте из корня согласованного checkout. Пока ветка не опубликована,
получите архив исходников у автора. [Выбор версии](delivery.md#публикация-ветки-и-pull-request)

```sh
npm --prefix extension ci
npm --prefix extension run build:dev
```

## Установка и регистрация

1. Откройте `chrome://extensions/`, включите **Режим разработчика**, выберите
   **Загрузить распакованное расширение** и укажите `extension/dist/`.
   Скопируйте фактический ID с карточки и закрепите иконку DayTrace.
2. Из корня проекта выполните следующие команды и введите свой ID.

   ```sh
   printf 'DayTrace Extension ID: '
   IFS= read -r daytrace_id
   tools/native-host-macos/install.sh "$daytrace_id"
   ```

3. Сверьте один `allowed_origins` нужного расширения, имя Host и исполняемый
   launcher. Команды ниже учитывают каталог стандартного Chrome и переопределение.

   ```sh
   daytrace_user_data="${DAYTRACE_CHROME_USER_DATA_DIR:-$HOME/Library/Application Support/Google/Chrome}"
   daytrace_manifest="$daytrace_user_data/NativeMessagingHosts/com.daytrace.browser_host.dev.json"
   cat "$daytrace_manifest"
   daytrace_launcher=$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).path' "$daytrace_manifest")
   test -x "$daytrace_launcher"
   ```

Для Chrome с `--user-data-dir` используйте один и тот же абсолютный
`DAYTRACE_CHROME_USER_DATA_DIR` в командах установки, проверки и удаления.
В `chrome://version/` **Profile Path** обычно заканчивается на `Default`
или `Profile 1`. Регистрация находится в корне user data, уровнем выше.
Установщик формирует launcher с абсолютными путями. Графический Chrome
может получить другой `PATH`, поэтому launcher должен указывать на
реальный исполняемый Node и иметь право запуска. Если выбор по `PATH`
не подходит, передайте `DAYTRACE_NODE=/opt/homebrew/bin/node` перед
командой установки, предварительно сверив существование этого пути.
[Регистрация Chrome](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#native-messaging-host-location)

## Проверка в Chrome

1. Нажмите **Обновить** у DayTrace или **Переподключиться** в popup.
2. В `chrome://extensions/` откройте ссылку **Service Worker**. В консоли
   включите уровни **Info** и **Verbose**. Ищите
   `Handshake completed` и `State synchronized`. На тестовой HTTP(S) вкладке
   смените заголовок или активную вкладку и проверьте `Activity event acknowledged`.
3. Откройте popup. Ожидается «Тестовый хост подключён». Проверьте заголовок
   и домен, выберите паузу и смените вкладку. После возобновления карточка
   отображает новый контекст. [Управление popup](popup-guide.md)
4. Для повторной проверки №6.2 откройте popup не менее 20 раз на разных
   тестовых вкладках и в двух окнах. Сверяйте карточку с окном, из которого
   открыли DayTrace. При неподтверждённом фокусе ожидайте «Ожидание».
   Для проверки фокуса выйдите в Finder или редактор и вернитесь в Chrome.
   Повторите с закрытыми DevTools. Старый сайт прекращает считаться
   активным после сигнала Chrome. [Ограничение Chrome API](architecture.md#события-и-состояние)
5. Для проверки reconnect завершите только проверенный PID тестового Host
   по [инструкции Host](../../tools/native-host-macos/README.md#ручная-проверка-в-chrome).
   Popup должен продолжить показывать доступную вкладку. Нажмите
   **Переподключиться**, затем проверьте новый handshake и свежий снимок.

## Автоматические тесты

Выполните команды из корня проекта.

```sh
npm --prefix extension run typecheck
npm --prefix extension test
node --test tools/native-host-macos/tests/*.test.mjs
sh -n tools/native-host-macos/install.sh
sh -n tools/native-host-macos/uninstall.sh
```

## Обновление и удаление

После правок повторите `npm --prefix extension run build:dev` и нажмите
**Обновить**. При смене ID повторите регистрацию с новым ID. Перед переносом
checkout удалите регистрацию из исходного пути, затем установите из нового.

Удалите или отключите DayTrace на `chrome://extensions/`. Выполните команду
из того же checkout, чтобы снять регистрацию.

```sh
tools/native-host-macos/uninstall.sh
```

Скрипт сверяет принадлежность файлов и удаляет собственную development-регистрацию.
Используйте тот же `DAYTRACE_CHROME_USER_DATA_DIR`, если задавали его при установке.
[Решение проблем](troubleshooting.md)
