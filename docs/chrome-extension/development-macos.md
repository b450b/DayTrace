# Chrome Extension: подготовка разработки на macOS

В фазе №5 расширение передаёт снимки браузерной активности тестовому локальному
Host. Рабочие команды приведены в [README расширения](../../extension/README.md),
регистрация и проверка в [руководстве Host](../../tools/native-host-macos/README.md).
Ниже сохранён снимок аудита фазы №1 и результаты проверки фазы №5.

## Состояние Git

На начало аудита рабочее дерево чистое, текущая ветка — `feature/chrome-extension`.
Она уже существовала и совпадала с локальными `main`, `origin/main` и проверенной
через `git ls-remote` основной веткой GitHub: `adbee874a7e87728f5e974c91adf1b2cd8bb1317`.
Remote `origin`: `https://github.com/b450b/DayTrace.git`, удалённый HEAD — `main`.
Удалённая `feature/chrome-extension` на момент проверки не обнаружена.
Конфликтов и незавершённого merge по состоянию рабочего дерева не обнаружено;
это не позволяет судить о неопубликованной работе остальных участников.

Последние коммиты: `adbee87` — удаление внутреннего распределения задач,
`e7e761f` — изменение README, `9aae0c3` — начальный каркас и документация.

Перед каждой работой:

```sh
git status --short
git branch --show-current
```

Все изменения и коммиты разрешены только в `feature/chrome-extension`.
Если текущая ветка другая, при чистом дереве используйте
`git switch feature/chrome-extension`; если этой ветки ещё нет — создайте её
от проверенной актуальной основной ветки командой `git switch -c feature/chrome-extension`.
При незакоммиченных изменениях или конфликте переключения остановитесь и
согласуйте действия с владельцем изменений. Не применяйте автоматический stash,
reset, clean, принудительное переключение, merge или rebase. Push требует разрешения.

## Проверенное окружение

Снимок на 2026-11-27, до настройки фазы №2. Версии получены командами
и из `Info.plist` установленных приложений.

| Инструмент | Результат | Назначение и ограничения |
|---|---|---|
| Архитектура | `arm64` | Apple Silicon |
| macOS | `26.6.2`, build `25G83` | Локальная разработка расширения |
| Git | `2.55.0` | Изоляция изменений и коммит |
| Node.js | `v26.10.0` | Будущие локальные инструменты TypeScript и тестовый host |
| npm | `11.19.1` | Уже установленный пакетный менеджер |
| Homebrew | `7.0.10` | Доступен; установки в фазе №1 не выполнялись |
| .NET SDK | `10.0.400`, RID `osx-arm64` | Установлен только SDK 10; проекты нацелены на .NET 8 |
| .NET runtime | `10.0.11` | Runtime 8 не обнаружен; WPF на Mac не запускается |
| Google Chrome | `158.0.8127.89` | `/Applications/Google Chrome.app`, бинарник universal с arm64 |
| Visual Studio Code | `1.144.1` | `/Applications/Visual Studio Code.app`, бинарник arm64; `code` есть в PATH |
| TypeScript | отсутствует | Нет `tsc` в PATH, локального пакета и глобальной установки npm |
| Python | `3.14.6` | Доступная альтернатива для тестового host; не выбран |
| Проверки JS/TS | проекта и команд нет | В Node доступны `node:test` и `node:assert/strict` |

Команды повторной проверки (запускать независимо, отсутствие одной не отменяет остальные):

```sh
uname -m
sw_vers
git --version
node --version
npm --version
brew --version
dotnet --info
command -v code tsc node npm brew dotnet python3
tsc --version
python3 --version
npm ls --global --depth=0
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' '/Applications/Google Chrome.app/Contents/Info.plist'
/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' '/Applications/Visual Studio Code.app/Contents/Info.plist'
```

В фазе №2 повторно проверены macOS 26.6.2 arm64, Node.js 26.10.0, npm 11.19.1,
Git 2.55.0 и Chrome 158.0.8127.89. Установленный Node совместим с npm и локальными
зависимостями расширения.

## Зависимости и сборка

В `extension/` настроен отдельный npm-проект. `typescript` и `@types/chrome`
установлены локально и зафиксированы в `package-lock.json`. Для чистой установки
используйте `npm ci`. Версию локального компилятора можно проверить командой
`./node_modules/.bin/tsc --version` из каталога расширения.

Сравнение вариантов:

| Вариант | Возможности | Решение для DayTrace |
|---|---|---|
| `tsc` | Проверяет типы, выпускает JavaScript; не собирает зависимости в bundle | Выбран: достаточно относительных ES-импортов без runtime npm-пакетов |
| esbuild | Собирает TS и зависимости в bundle; проверку типов нужно выполнять отдельно | Рассмотреть, если действительно появятся runtime npm-зависимости |
| Vite | Dev server и сборка frontend-проекта | Для текущей фоновой задачи лишняя настройка |

Основание: [опции tsc](https://www.typescriptlang.org/docs/handbook/compiler-options.html),
[API esbuild](https://esbuild.github.io/api/), [описание Vite](https://vite.dev/guide/).

`tsconfig.json` включает `strict`, `noEmitOnError`, ES2022 и `WebWorker`.
Общие декларации `@types/chrome` ссылаются на типы DOM для API страниц.
`skipLibCheck` пропускает проверку самих деклараций. Исходники расширения продолжают
проверяться строго и используют типы Chrome. При добавлении модулей используйте
относительные импорты с расширением `.js` в TS, чтобы Chrome мог загрузить результат
компиляции. Динамический `import()` в extension Service Worker недоступен.
См. [Service Worker basics](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/basics).

## Проверки на Mac

### Уровень 1: TypeScript

Из `extension/` запустить `npm run typecheck`, `npm test` и `npm run build`.
Тесты на `node:test` проверяют нормализацию hostname, модель снимка, запросы Chrome,
переходы, дедупликацию и порядок асинхронных ответов. Подмена Chrome API и управляемые
Promise позволяют воспроизводить гонки без сети и браузера.

### Уровень 2: Chrome

Загрузить `extension/dist/` через режим разработчика. Иконка DayTrace включает
подробную диагностику. Ручные проверки фокуса, нескольких окон, навигации,
инкогнито и перезапуска описаны в [README расширения](../../extension/README.md#ручная-проверка-отслеживания).
Остановку и пробуждение worker стоит проверить отдельно с закрытыми DevTools,
поскольку открытая консоль может удерживать его активным.
Использовать вымышленные страницы и не сохранять реальные заголовки в документации.

### Уровень 3. Native Messaging в фазе №5

Тестовый Host на Node.js использует стандартную библиотеку. Он читает кадры из
stdin, проверяет протокол v1, отвечает через stdout и пишет техническую диагностику
в stderr. Установщик формирует launcher с абсолютным путём к Node. Это позволяет
запустить его из Chrome с окружением, отличным от терминала.

В фазе №5 повторно проверены macOS 26.6.2 (25G83) arm64, Chrome 158.0.8127.89,
Node.js 26.10.0, npm 11.19.1, Python 3.14.6, Git 2.55.0 и .NET SDK 10.0.400.
Node найден в `/opt/homebrew/bin/node`, Python установлен из Python.framework,
.NET расположен в Homebrew. Для Host и тестов используется Node.js.

Автоматические проверки охватывают Chrome API через mock, реальный процесс с
бинарными stdin/stdout, частичное чтение, Unicode и ошибочные кадры, а также
установщик и launcher во временном каталоге. На Chrome 158.0.8127.89 дополнительно
проверены запуск из стандартного профиля и замена процесса Host через 30,6 секунды
после его остановки. Во временном профиле того же Chrome журнал Service Worker
подтвердил handshake, ACK изменения заголовка, reconnect, повторную синхронизацию
и новый ACK на синтетической странице. [Команды и ожидаемые результаты](../../tools/native-host-macos/README.md).

`DayTrace.BrowserHost` содержит `.gitkeep`. Core и Storage нацелены на `net8.0`,
Desktop использует WPF. В фазе №6 обе сборки проверены локально, а handshake,
ACK и reconnect development-Host повторно проверены в Chrome во временном профиле.
Production-сборка в отдельном профиле Chrome сообщила об отсутствующем Host
и запланировала повтор через 120 секунд при доступной development-регистрации.
`System.Text.Json` на .NET 10 прочитал 8 обменов, 3 production-ответа и корректно
отклонил 7 отрицательных запросов во временном тесте с типизированными DTO.
Существующий WPF-проект успешно кросс-собран с `-p:EnableWindowsTargeting=true`
на Mac. Выполнение Desktop, регистрация Windows и сквозная C#-интеграция
требуют Windows и отсутствующих компонентов команды. [Протокол](integration-contract.md) ·
[Проверка на Windows](integration-windows.md).

### Что обязательно проверять на Windows

Регистрацию host в реестре и соответствие Extension ID, запуск C#-процесса из Chrome,
локальный IPC к реальному Desktop, недоступность Desktop, перезапуск процессов,
передачу в Core, сопоставление активного процесса и окна, idle/lock/pause,
непересекающиеся интервалы и сохранение через Storage. WPF запускается только там.
Существующий CI `.github/workflows/build.yml` собирает Desktop на Windows с SDK 8,
но не проверяет расширение, Native Messaging или учёт времени.

## Если инструментов не хватает

На проверенном Mac дополнительные системные инструменты для разработки расширения
не потребовались. Локальный TypeScript устанавливается через `npm ci` внутри `extension/`.

На новом Mac безопасные варианты установки (предложение, не выполнено):

- Git, если отсутствует: `xcode-select --install`, затем `git --version`.
- Node/npm, если отсутствуют, при уже установленном Homebrew: `brew install node`,
  затем `node --version` и `npm --version`; сначала проверить, нет ли другого Node в PATH.
- Chrome: `brew install --cask google-chrome`; проверить версию через `Info.plist`.
- VS Code: `brew install --cask visual-studio-code`; проверить `Info.plist` и установить
  команду `code` из Command Palette, если она нужна в терминале.
- Homebrew, если отсутствует: следовать [официальной инструкции](https://docs.brew.sh/Installation)
  после просмотра требований; не выполнять произвольные shell-скрипты.
- Для будущего запуска `net8.0` C# host потребуется совместимый SDK/runtime:
  [официальная установка .NET на macOS](https://learn.microsoft.com/en-us/dotnet/core/install/macos).
  На Apple Silicon выбирать Arm64 и проверить `dotnet --list-sdks` и
  `dotnet --list-runtimes`. Установка SDK 8 рядом с 10 требует согласования способа
  установки и PATH; текущая таблица Microsoft не относит .NET 8 к поддерживаемым
  версиям на macOS 26. Не менять TargetFramework проекта ради Mac; для TS это не блокер.

Команды системных установок здесь приведены для самостоятельного выбора;
установки с `sudo` и изменения глобальной среды в фазе №1 не выполнялись.

## Типичные проблемы

- Ошибки сборки и запуска расширения разобраны в [README расширения](../../extension/README.md#типичные-ошибки).
- Host не найден: проверить имя, пользовательский каталог регистрации, абсолютный путь,
  права запуска и `allowed_origins` после изменения Extension ID.
- Обрыв протокола: stdout занят логами либо неверно посчитаны UTF-8 bytes/framing.
- SDK 10 не означает наличие runtime 8 или поддержку запуска WPF на Mac.
- В sandbox DNS GitHub может быть недоступен: первая попытка `git ls-remote` завершилась
  `Could not resolve host`; повтор с разрешённым сетевым доступом прошёл. Это не конфликт Git.

## Проверка результата фазы №1

Прочитаны все tracked исходники и конфигурации, включая скрытый workflow и `.gitkeep`.
Существующие исходники, SQL, fixtures, CI и целевые платформы не изменяются.
Проверить `git diff --check`, staged diff, относительные ссылки и JSON-примеры контракта.
Добавлять в коммит только два документа и `extension/README.md`, без `git add .`.
Сообщение: `docs(chrome): prepare extension architecture and macOS development setup`.
В отчёте коммита фиксируются результаты проверок и остаточные ограничения.
