# Приёмка и передача Chrome Extension

## Результат

**READY WITH LIMITATIONS.** Расширение готово к Code Review и демонстрации
на macOS. Сквозная установка Windows требует C# BrowserHost, работающего
приёмника Desktop и системного сборщика. Каталог `src/DayTrace.BrowserHost/`
в проверенном `origin/main` и в ветке расширения содержит `.gitkeep`.

## Соответствие заданию

| Требование | Реализация | Подтверждающая проверка | Статус |
|---|---|---|---|
| Заголовок и hostname | `active-tab.ts`, `context.ts`. Unicode, пустые заголовки, HTTP(S), служебные страницы | Тесты нормализации, запросов и реальный popup | PASS |
| Исключить полный URL | `URL.hostname`, валидация `native-protocol.ts` и фильтр заголовков в формате URL | Протокол, локальный кадр в Chrome на фазе №7, отрицательные fixtures | PASS |
| Переключения вкладок и окон, смена адреса и заголовка, закрытие | Подписки `browser-events.ts` и повторное чтение действительного состояния | Тесты событий и Chrome в двух окнах | PASS |
| Потеря фокуса и возврат | `WINDOW_ID_NONE`, проверка `window.focused` и инвалидация запросов | Автоматические тесты, Chrome и системные сигналы при сворачивании на фазе №7 | PASS для сигналов Chrome |
| Гарантированное определение foreground | Системный источник Windows предусмотрен для Core | В фазе №7 зафиксирован переход macOS без callback Chrome. Потребуется реализация системного компонента | BLOCKED |
| Исключить устаревший контекст | Ревизии трекера и popup, очистка очереди, актуальный `state_sync` | Детерминированные регрессии №6.2 и №7, повторный E2E | PASS |
| Native Messaging, handshake, ACK, reconnect | Транспорт v1 и Node.js dev Host | Интеграционные и process-тесты, Chrome запустил зарегистрированный процесс | PASS на macOS |
| Передача настоящему DayTrace | Production-сборка и контракт для C# | Сборка и fixtures проверены. Отсутствуют исполняемый C# Host и IPC | BLOCKED |
| Popup, статусы, пауза, возобновление, переподключение и темы | `popup.ts`, `popup-view.ts`, `user-preferences.ts` | Реальная панель, все три темы, пауза при пробуждении, новый Host без потери выбранной вкладки | PASS |
| Сборка, установка, удаление и решение проблем | README и инструкции платформ | Чистый checkout, автоматическая регистрация/удаление в тестовом каталоге macOS | PASS на macOS |
| Реестр, установка и удаление на Windows | Инструкция для HKCU с защитой чужого манифеста | Инструкция проверена по исходникам и документации Chrome | NOT RUN на Windows |

## Финальные проверки

Тестовая среда — Apple Silicon, macOS 26.6.2, Chrome 158.0.8127.89,
Node.js 26.10.0, npm 11.19.1 и Git 2.55.0. Протокол дополнительно
проверяли с `System.Text.Json` на .NET 10 в фазе №7.

| Проверка | Команда или метод | Результат | Граница проверки |
|---|---|---|---|
| Чистая установка | `npm --prefix extension ci` | PASS | Новый временный checkout. Исходный `node_modules` сохранён |
| Типы и сборка | `npm --prefix extension run typecheck`, `build`, `build:dev`, `build:prod` | PASS | Оба манифеста, модули и ресурсы popup |
| Unit и интеграция | `npm --prefix extension test` | 173 PASS, 0 FAIL, 0 пропущено | Трекер, протокол и popup, включая подмену Chrome API |
| Production worker | Из `extension/` выполнить `DAYTRACE_TEST_BUILD=production node --test tests/service-worker.test.mjs` | 1 PASS | Тестовая реализация Chrome API |
| Process, framing и регистрация | `node --test tools/native-host-macos/tests/*.test.mjs`, `sh -n` для install/uninstall | 20 PASS, 0 FAIL, 0 пропущено, синтаксис PASS | Реальный Node.js Host и временная регистрация |
| Ключевая регрессия №6.2 | Настоящий Chrome, два окна и синтетические HTTP(S) страницы во временном профиле | 22 повторных открытия прошли, включая 12 при смоделированном неподтверждённом фокусе. Повторные открытия в стабильном окне не создавали событий активности | Состояние фокуса в части прогона введено тестом |
| Жизненный цикл и безопасный reconnect | Native Host и popup в реальном Chrome | PASS, включая паузу, свежий снимок, отключение Host, его замену, пробуждение worker и завершение процесса при выходе Chrome | Тестовый Node.js Host macOS |
| Coverage | Из `extension/` выполнить `node --test --experimental-test-coverage --test-coverage-include='dist/*.js'` | 73,10% строк, 68,52% ветвлений | Покрытие JavaScript, без сквозных прогонов |
| Конфиденциальность | Manifest, протокол, тесты popup и текущая локальная регистрация | PASS для разрешений, фильтрации URL, паузы, инкогнито, локальных ресурсов и точного origin | Настоящий Windows Host отсутствует |
| Ручные жесты macOS | Cmd+Tab, Cmd+H, полноэкранный режим, Spaces и различные конфигурации DevTools | NOT RUN в финальном прогоне | Повторить по инструкции macOS |
| Windows E2E и тесты C# BrowserHost | Ожидаются BrowserHost, Desktop и системный источник | BLOCKED | Тестового проекта BrowserHost в checkout нет |
| Lint | Отдельной команды в `package.json` нет | NOT RUN | Выполнены типы, тесты и проверка diff |

[Отчёт QA фазы №7](testing-report.md) · [Ручная проверка macOS](development-macos.md#проверка-в-chrome) ·
[Сквозная проверка Windows](integration-windows.md#сценарий-сквозной-проверки-после-появления-c-компонентов)

## Публикация ветки и Pull Request

На момент проверки `origin/HEAD` указывает на `origin/main`, ветка
`feature/chrome-extension` на GitHub отсутствует. Если состояние изменится,
сначала повторите `git fetch origin` и `git branch -vv`. Для существующей
удалённой ветки проверьте `git merge-base --is-ancestor
origin/feature/chrome-extension HEAD`. Код выхода 0 допускает обычное
обновление. При расхождении сравните обе стороны через `git log --left-right
--oneline origin/feature/chrome-extension...HEAD` и согласуйте историю с
командой перед публикацией.

Если проверка нужна до push, можно передать архив без `.git`, `node_modules`
и локальных сборок. Из корня DayTrace выполните
`git archive --format=zip --output=../daytrace-chrome.zip feature/chrome-extension`.

1. После согласования публикации текущего checkout выполните
   `git push -u origin feature/chrome-extension`. Для уже опубликованной
   ветки с совместимой историей достаточно `git push origin feature/chrome-extension`.
2. Откройте репозиторий DayTrace, выберите **Pull Requests → New pull request**.
3. Укажите **base** `main` и **compare** `feature/chrome-extension`.
4. Просмотрите **Commits** и **Files changed**. Сверьте размеры, область
   расширения, документацию и тесты. Проверьте отсутствие локальных
   путей, пользовательских данных и изменений `src/`.
5. Вставьте заголовок и описание ниже, назначьте reviewer и нажмите
   **Create pull request**. Это открывает обсуждение. Решение об
   объединении принимает команда.
6. На замечания отвечайте в обсуждениях. Исправления отправляйте новыми
   коммитами с русскими сообщениями в ту же ветку. GitHub обновит PR.
   [Создание Pull Request](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/proposing-changes-to-your-work-with-pull-requests/creating-a-pull-request)

## Готовый текст Pull Request

**Заголовок**

`feat(chrome): реализовать отслеживание вкладок и локальный обмен DayTrace`

````markdown
## Описание

Расширение передаёт заголовок и hostname текущей подтверждённой вкладки по
локальному Native Messaging. Проверен тестовый Host на macOS. Подготовлены
production-сборка, контракт v1 и инструкция для будущего C# BrowserHost.

## Реализованные возможности

- Снимки активной вкладки, смена вкладок и окон, изменения адреса и
  заголовка, обработка доступных сигналов фокуса Chrome.
- Рукопожатие, ACK, ограниченная очередь, reconnect и свежий снимок.
- Popup с выбранной вкладкой, статусом канала, паузой, возобновлением,
  ручным переподключением и тремя темами.

## Архитектура

Service Worker принимает браузерные события и публикует подтверждённый
контекст через Native Port. Popup запрашивает выбранную вкладку своего окна
отдельно. Dev Host проверяет сообщения v1 и отвечает через stdout. Production
использует собственное имя Host. Расчёт интервалов и IPC с Desktop относятся
к Windows-компонентам проекта.

## Изменённые компоненты

- `extension/` — Manifest V3, Service Worker, popup, сборка и тесты.
- `tools/native-host-macos/` — Node.js Host, framing и установка.
- `contracts/native-messaging/` — синтетические fixtures v1 и Windows-шаблон.
- `docs/chrome-extension/` — инструкции, контракт и отчёты проверок.
- `README.md` и `.gitignore` — указатели на интеграцию и исключения локальных сборок и отчётов покрытия.

## Тестирование

Выполните команды из корня DayTrace.
```sh
npm --prefix extension ci
npm --prefix extension run typecheck
npm --prefix extension test
npm --prefix extension run build
npm --prefix extension run build:dev
npm --prefix extension run build:prod
node --test tools/native-host-macos/tests/*.test.mjs
```

Чистая установка и обе сборки прошли. Расширение — 173/173, тестовый Host —
20/20, дополнительный тест production worker — 1/1. На macOS с Chrome
158 выполнены 22 повторных открытия popup, проверка двух окон, handshake,
ACK, reconnect и пауза. Windows E2E ожидает командную реализацию.

## Инструкция проверки

1. Соберите `build:dev` и загрузите `extension/dist/`.
2. Скопируйте ID и зарегистрируйте dev Host по
   `docs/chrome-extension/development-macos.md`.
3. Откройте две тестовые вкладки. Сверьте заголовок, домен и статус
   «Тестовый хост подключён». Проверьте паузу, возобновление и reconnect.

## Безопасность

В сообщении передаются заголовок, hostname и технические поля. Полный URL
и данные инкогнито исключены. Пауза прекращает чтение метаданных, история
вкладок не записывается. Host разрешён конкретному origin, а ответы и кадры
валидируются.

## Известные ограничения

Chrome может пропустить сигнал смены foreground. Для системного учёта
нужен источник Windows. При обрыве канала часть переходов может потеряться,
после восстановления отправляется свежий снимок. Тестовый ACK подтверждает
проверку сообщения. Сквозные Windows-проверки требуют C# Host, Desktop IPC
и системного сборщика, а семантика Desktop ACK согласуется командой.

## Чек-лист

- [x] Исходный код проверен.
- [x] TypeScript проходит проверку типов.
- [x] Автоматические тесты выполнены.
- [x] Сборки проверены в чистом checkout.
- [x] Документация обновлена.
- [x] В изменениях не обнаружены секреты и пользовательские данные.
- [x] Изменения относятся к Chrome Extension.
- [x] Ограничения Windows-интеграции описаны.
````

## Сообщение команде

> Привет! Chrome-часть DayTrace готова к Code Review. Код и тесты в локальной
> ветке `feature/chrome-extension`. Из корня выполните
> `npm --prefix extension ci` и `npm --prefix extension run build:dev`.
> Для Windows используется `build:prod`. Установка расширения, ID и регистрация
> Host описаны в `docs/chrome-extension/development-macos.md` и
> `docs/chrome-extension/integration-windows.md`. На Mac проверен обмен с
> тестовым Node.js Host, включая reconnect и паузу. На Windows ещё нужны C#
> BrowserHost, IPC с Desktop и системный сборщик. Затем вместе проверим
> доставку снимков, поведение при Alt+Tab и отсутствие двойного учёта.
