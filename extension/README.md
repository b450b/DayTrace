# Расширение DayTrace для Google Chrome

Расширение передаёт заголовок и домен активной вкладки в приложение DayTrace через локальный Native Messaging. Полный URL, содержимое страниц и данные вкладок инкогнито не передаются. Расширение хранит настройки интерфейса и паузы. Историю хранит настольное приложение в локальной SQLite.

## Установка на Windows

Загрузите папку `extension` из полного пакета Windows на странице `chrome://extensions` и свяжите её с приложением по ID. [Пошаговая инструкция и проверка](../docs/chrome-extension/integration-windows.md)

## Сборка и тесты

Из корня репозитория, с Node.js 22 или новее:

```sh
npm --prefix extension ci
npm --prefix extension run typecheck
npm --prefix extension test
npm --prefix extension run build:prod
```

| Сборка | Папка | Локальный компонент |
|---|---|---|
| `build:prod` | `dist-prod/` | C# BrowserHost в Windows |
| `build:dev` | `dist/` | Тестовый Node.js Host на macOS |

Команда `build` использует режим разработки и позволяет переопределить имя тестового компонента через `DAYTRACE_NATIVE_HOST`. Для сквозного запуска под Windows собирайте полный пакет по [инструкции в README](../README.md#запуск-и-проверка).

- [Архитектура расширения](../docs/chrome-extension/architecture.md)
- [Формат сообщений и восстановление связи](../docs/chrome-extension/integration-contract.md)
- [Тестовый запуск на macOS](../docs/chrome-extension/development-macos.md)
- [Решение проблем](../docs/chrome-extension/troubleshooting.md)
