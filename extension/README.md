# DayTrace Chrome Extension

## Описание

Расширение определяет, какая вкладка Chrome выбрана и подтверждён ли фокус
браузера. Оно передаёт контекст локальному Native Host для DayTrace.

## Возможности

- Считывает заголовок и hostname обычной вкладки HTTP(S). Обрабатывает смену
  вкладок, окон, адреса и заголовка, закрытие вкладки и сигналы фокуса Chrome.
- Подключается через Native Messaging. Проверяет рукопожатие и ACK, после
  обрыва восстанавливает соединение и отправляет свежий снимок.
- Показывает выбранную вкладку, статус отслеживания и статус Host. Предлагает
  паузу, возобновление, ручное переподключение и три темы оформления.

## Технологии

TypeScript, Manifest V3, Chrome APIs, HTML/CSS, npm, локальный `tsc` и `node:test`.
Тестовый Host на macOS использует стандартную библиотеку Node.js.

## Архитектура

Service Worker получает события Chrome, Activity Tracker проверяет состояние
вкладки и фокуса, а транспорт отправляет наблюдения. Popup запрашивает выбранную
вкладку отдельно через тот же worker. Это позволяет показать заголовок, когда
фокус не подтверждён и отслеживание находится в состоянии «Ожидание».
[Схема и потоки данных](../docs/chrome-extension/architecture.md)

## Требования

- Git для работы с checkout или готовый архив этой ветки от команды.
- Google Chrome 120+.
- Node.js 22+ и совместимый npm. Глобальный TypeScript не нужен.
- Для будущей сквозной установки на Windows дополнительно нужны Windows,
  опубликованный C# BrowserHost и Desktop с IPC. [Требования Windows](../docs/chrome-extension/integration-windows.md)

## Быстрый старт

Выполните команды из корня DayTrace.

```sh
npm --prefix extension ci
npm --prefix extension run build:dev
```

| Команда в `extension/` | Каталог | Native Host |
|---|---|---|
| `npm run build:dev` | `dist/` | `com.daytrace.browser_host.dev` |
| `npm run build:prod` | `dist-prod/` | `com.daytrace.browser_host` |
| `npm run build` | `dist/` | Development по умолчанию, имя можно переопределить через `DAYTRACE_NATIVE_HOST` |

Поддерживайте одну активную сборку DayTrace в профиле Chrome. При загрузке
из другого каталога ID может измениться. Явные команды `build:dev` и `build:prod`
берут имя из своего шаблона и не используют переменную переопределения.

## Установка в Google Chrome

1. Откройте `chrome://extensions/` и включите **Режим разработчика**.
2. Нажмите **Загрузить распакованное расширение**. Выберите папку сборки
   `extension/dist/` или `extension/dist-prod/`, где лежит `manifest.json`.
3. Скопируйте ID с карточки и закрепите DayTrace через меню расширений.
4. После пересборки нажмите **Обновить** на карточке. Для удаления нажмите
   **Удалить**. Регистрация Host удаляется отдельно по инструкции платформы.

## Подключение к DayTrace

Production-сборке нужен отдельный C# BrowserHost с протоколом v1 и связью
с Desktop. В текущем checkout каталог `src/DayTrace.BrowserHost/` содержит
`.gitkeep`. Полный запуск Windows-цепочки ожидает реализацию команды.
[Контракт протокола](../docs/chrome-extension/integration-contract.md) ·
[Задачи интеграции](../docs/chrome-extension/integration-checklist.md)

## Разработка на macOS

Соберите `build:dev` и зарегистрируйте тестовый Node.js Host для фактического
ID. Он проверяет локальный обмен и завершает работу при закрытии потока.
[Сборка, регистрация и удаление на Mac](../docs/chrome-extension/development-macos.md)

## Установка на Windows

Соберите `build:prod` и загрузите `extension/dist-prod/`. Когда команда
предоставит рабочий BrowserHost и Desktop, зарегистрируйте Host для
реального ID и проверьте сквозной сценарий. [Инструкция Windows](../docs/chrome-extension/integration-windows.md)

## Использование

Нажмите иконку DayTrace. Карточка **Текущая вкладка** показывает заголовок,
домен и состояние отслеживания. Соединение, пауза, возобновление, ручное
переподключение, темы и версия описаны в [руководстве popup](../docs/chrome-extension/popup-guide.md).

## Тестирование

Выполните команды из корня DayTrace.

```sh
npm --prefix extension run typecheck
npm --prefix extension test
node --test tools/native-host-macos/tests/*.test.mjs
```

`npm test` собирает `extension/dist/` и запускает модульные и интеграционные
тесты с подменой Chrome API. Второй набор проверяет реальный дочерний процесс
и временную регистрацию. [Отчёт фазы №7](../docs/chrome-extension/testing-report.md) ·
[Приёмка и передача](../docs/chrome-extension/delivery.md)

## Структура проекта

```text
extension/
  package.json, package-lock.json, tsconfig.json
  scripts/build.mjs      # сборка development и production
  public/                # manifest, popup и локальные ресурсы
  src/                   # worker, трекер, IPC и интерфейс
  tests/                 # тесты расширения
tools/native-host-macos/ # Node.js Host, framing и установка
contracts/native-messaging/ # примеры v1 и шаблон Windows
docs/chrome-extension/  # инструкции, контракт и отчёты
```

## Конфиденциальность

По локальному каналу передаются заголовок, hostname, технические ID,
время наблюдения и состояние. Полный адрес, путь, query и fragment
в снимок не входят. Инкогнито исключено. Расширение не считывает содержимое
страниц, cookies, пароли и ввод. Пауза прекращает чтение контекста Chrome.
Локально сохраняются тема и флаг паузы, история вкладок не сохраняется.
Подробная диагностика development может показывать заголовки, поэтому
для демонстрации используйте синтетические страницы.

## Известные ограничения

Chrome не всегда сообщает о смене foreground приложения macOS. Для
системного учёта нужен источник активности Windows. Быстрые промежуточные
переходы могут объединяться, а после обрыва соединения отправляется
актуальный снимок. ACK тестового Host подтверждает проверку сообщения.
[Ограничения контракта](../docs/chrome-extension/integration-contract.md)

## Решение проблем

Сначала проверьте папку сборки, **Ошибки** на карточке расширения и консоль
**Service Worker**. [Таблица симптомов и действий](../docs/chrome-extension/troubleshooting.md)

## Дополнительная документация

- [Архитектура Chrome Extension](../docs/chrome-extension/architecture.md)
- [Native Host: реализация и диагностические команды](../tools/native-host-macos/README.md)
- [Общие синтетические fixtures и шаблон Windows](../contracts/native-messaging/README.md)
- [Демонстрация и вопросы преподавателя](../docs/chrome-extension/demo-guide.md)
- [Результаты приёмки, текст PR и сообщение команде](../docs/chrome-extension/delivery.md)
