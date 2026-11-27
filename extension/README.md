# DayTrace для Chrome

Расширение будет передавать контекст активной вкладки локальному приложению DayTrace.
В фазе №2 работает технический каркас на TypeScript и Manifest V3. Service Worker
выводит диагностику через Chrome Runtime API. Чтение вкладок, учёт времени
и связь с настольным приложением запланированы на следующие фазы.

Для разработки нужны Node.js 22 или новее с npm, Git и Google Chrome с поддержкой
Manifest V3. На macOS также проверены Node.js 26 и Chrome 158. Сборка использует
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
    build.mjs            # запуск tsc и копирование manifest
  src/
    service-worker.ts    # диагностические события Chrome
  dist/                  # результат сборки, исключён из Git
    manifest.json
    service-worker.js
```

## Сборка и разработка

Выполните из корня DayTrace:

```sh
cd extension
npm ci
npm run typecheck
npm run build
```

`typecheck` проверяет типы без генерации файлов. `build` разбирает исходный manifest
как JSON, компилирует TypeScript и после успешной компиляции копирует manifest в `dist/`.
Исправляйте исходники в `src/` и `public/`. Корневой `.gitignore` исключает
`node_modules/` и `dist/`.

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
4. Убедитесь, что **DayTrace 0.1.0** включён. Если Chrome показывает кнопку
   **Ошибки**, откройте её, чтобы увидеть причину.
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

Для проверки правки временно измените текст первой строки в `src/service-worker.ts`,
пересоберите проект и нажмите **Обновить** в `chrome://extensions/`. Снова откройте
консоль worker и проверьте новый текст. Затем верните исходную строку и пересоберите.
См. [загрузку расширения](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world)
и [отладку Service Worker](https://developer.chrome.com/docs/extensions/get-started/tutorial/service-worker-events).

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

Диагностике достаточно `chrome.runtime`, поэтому manifest фазы №2 не запрашивает
разрешений. В фазе №3 для автоматического чтения URL и заголовка потребуется
`tabs`. `storage` понадобится при добавлении сохраняемого состояния,
а `nativeMessaging` относится к фазе №5. `activeTab` даёт временный доступ
после действия пользователя и не подходит для запланированного фонового наблюдения.

См. [окружение и план проверок на macOS](../docs/chrome-extension/development-macos.md)
и [архитектуру интеграции](../docs/chrome-extension/integration-contract.md).
