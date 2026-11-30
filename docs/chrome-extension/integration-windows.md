# Установка DayTrace Chrome Extension на Windows

Production-сборка Chrome готова к проверке контракта v1. Для сквозного запуска
нужны исполняемый C# BrowserHost, приёмник IPC в Desktop и системный сборщик.
На проверенных ветках `src/DayTrace.BrowserHost/` содержит только `.gitkeep`.
Команды публикации Host становятся применимы после получения его проекта от команды.

Сборку расширения и контракт проверили на macOS. Команды HKCU, запуск
BrowserHost, IPC, системный фокус и сквозной сценарий ниже остаются
непроверенными на Windows.

## Сборка и установка расширения

1. Используйте 64-битную Windows, Google Chrome 120+, Git, PowerShell,
   Node.js 22+ и совместимый npm. Для сборки текущего WPF-проекта
   нужен .NET 8 SDK. Выполнение опубликованного Host зависит от способа его
   поставки. Проверьте `dotnet --list-sdks` и `dotnet --list-runtimes`.

   Если ветка опубликована, из клона DayTrace выполните `git fetch origin`
   и `git switch --track origin/feature/chrome-extension` при первом checkout.
   Если локальная ветка уже существует, используйте
   `git switch feature/chrome-extension`. До публикации нужен checkout или
   архив исходников от автора. После объединения используйте согласованную
   основную ветку. [Порядок передачи](delivery.md#публикация-ветки-и-pull-request)
2. Из корня DayTrace соберите расширение и Desktop.

   ```powershell
   npm --prefix extension ci
   npm --prefix extension run typecheck
   npm --prefix extension test
   npm --prefix extension run build:prod
   dotnet build .\src\DayTrace.Desktop\DayTrace.Desktop.csproj -c Release
   ```

3. Для будущего Host возьмите фактический `.csproj` и параметры публикации у
   разработчика. Проверьте TFM, `OutputType`, архитектуру, runtime и наличие
   Windows-зависимостей. Пример ниже принимает существующий путь из команды,
   выбирает framework-dependent публикацию и выводит файлы рядом с executable.
   Если команда поставляет готовую сборку, используйте её publish-каталог.

   ```powershell
   $project = (Resolve-Path -LiteralPath (Read-Host 'Путь к существующему .csproj BrowserHost')).Path
   $rid = Read-Host 'RID от команды, например win-x64 или win-arm64'
   dotnet build $project -c Release
   if ($LASTEXITCODE -ne 0) { throw 'BrowserHost build failed' }

   $publish = Join-Path (Get-Location).Path 'src\DayTrace.BrowserHost\bin\production-publish'
   dotnet publish $project -c Release -r $rid --self-contained false -o $publish
   if ($LASTEXITCODE -ne 0) { throw 'BrowserHost publish failed' }
   Get-ChildItem -LiteralPath $publish
   ```

   При framework-dependent публикации нужен совместимый runtime на Windows.
   Берите exe из publish-каталога вместе с DLL, `.deps.json`,
   `.runtimeconfig.json` и остальными файлами. Self-contained поставка
   включает runtime и согласуется командой отдельно. [Модели публикации .NET](https://learn.microsoft.com/en-us/dotnet/core/deploying/).
4. Откройте `chrome://extensions/`, включите **Режим разработчика**, нажмите
   **Загрузить распакованное расширение** и выберите `extension/dist-prod/`.
   Убедитесь, что DayTrace включён, и закрепите иконку в меню расширений.
   Скопируйте реальный ID с карточки расширения или из
   `chrome.runtime.id` в консоли Service Worker. Используйте один экземпляр
   DayTrace в тестируемом профиле. ID каталога `dist/` может отличаться.

## Пользовательская регистрация

Шаблон production Native Host находится в
[windows-host.template.json](../../contracts/native-messaging/windows-host.template.json).
Он задаёт то же имя, что и `build:prod`. Для проверки заполните абсолютный путь к
опубликованному exe и единственный origin. Шаблон в репозитории сохраняйте пустым.
Chrome ищет значение по умолчанию соответствующего ключа, сначала в 32-битном,
затем в 64-битном представлении реестра. Используйте `HKCU` текущего пользователя.
[Регистрация Native Messaging в Windows](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#native-messaging-host-location).

Выполните подготовку в PowerShell из корня репозитория.

```powershell
$templatePath = '.\contracts\native-messaging\windows-host.template.json'
$config = Get-Content -Raw -LiteralPath $templatePath | ConvertFrom-Json
$hostName = $config.name
if ($hostName -cnotmatch '^[a-z0-9_]+(\.[a-z0-9_]+)*\z' -or $config.type -cne 'stdio') {
    throw 'Invalid Native Messaging template'
}

$id = Read-Host 'Реальный ID production-расширения'
if ($id -cnotmatch '^[a-p]{32}\z') { throw 'Invalid Chrome extension ID' }
$exe = Get-Item -LiteralPath (Read-Host 'Путь к опубликованному BrowserHost.exe') -ErrorAction Stop
if ($exe.PSIsContainer -or $exe.Extension -ine '.exe') { throw 'Expected a BrowserHost executable' }
$config.path = $exe.FullName
$config.allowed_origins = @("chrome-extension://$id/")

$registration = Join-Path $env:LOCALAPPDATA 'DayTrace\NativeMessagingHosts'
$manifestPath = Join-Path $registration "$hostName.json"
$registryPath = "HKCU\Software\Google\Chrome\NativeMessagingHosts\$hostName"
$subKey = $registryPath.Substring(5)
reg.exe query $registryPath /ve /reg:32
reg.exe query $registryPath /ve /reg:64
```

Если ключ уже указывает на другой файл или принадлежит другой установке,
остановитесь и согласуйте изменения с владельцем. Если обнаружены конфликтующие
представления, сначала выясните, какой манифест реально открывает Chrome. Отказ
`query` из-за отсутствующего ключа при первой установке ожидаем. Для
повторной установки убедитесь, что старый манифест принадлежит этой записи
DayTrace. Допустимые изменения при повторе — реальный ID и обновлённый exe
той же production-установки. При сомнении сохраните её исходные файлы и запись.

После проверки выполните запись.

```powershell
foreach ($view in @('Registry32', 'Registry64')) {
    $root = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
        [Microsoft.Win32.RegistryHive]::CurrentUser, [Microsoft.Win32.RegistryView]$view)
    try {
        $key = $root.OpenSubKey($subKey)
        if ($null -ne $key) {
            try {
                if ($key.GetValue('') -ine $manifestPath) { throw 'Refusing to overwrite a foreign registration' }
            } finally { $key.Dispose() }
        }
    } finally { $root.Dispose() }
}
[IO.Directory]::CreateDirectory($registration) | Out-Null
if (Test-Path -LiteralPath $manifestPath) {
    $item = Get-Item -LiteralPath $manifestPath -ErrorAction Stop
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Expected a regular manifest file'
    }
    $existing = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
    if ($existing.name -cne $hostName -or $existing.description -cne $config.description -or $existing.type -cne 'stdio') {
        throw 'Refusing to overwrite a foreign manifest'
    }
}
$json = $config | ConvertTo-Json -Depth 3
[IO.File]::WriteAllText($manifestPath, $json, [Text.UTF8Encoding]::new($false))
Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
reg.exe add $registryPath /ve /t REG_SZ /d "$manifestPath" /f /reg:64
if ($LASTEXITCODE -ne 0) { throw 'Native Messaging registration failed' }
reg.exe query $registryPath /ve /reg:64
```

Убедитесь, что только нужный ID находится в `allowed_origins`, путь к exe
существует и значение реестра указывает на созданный JSON. Пути с пробелами
передаются отдельными аргументами. При `Host not found` проверьте также
32-битное представление и возможную системную регистрацию в `HKLM`.
При `Access forbidden` сверьте origin с ID и политиками Chrome. При ошибке
старта проверьте publish-каталог, архитектуру exe и совместимый runtime.
Системная регистрация и глобальная Execution Policy для этих шагов не нужны.

### Обновление и удаление

Для обновления выполните `npm --prefix extension run build:prod` из корня
репозитория и нажмите **Обновить** на карточке DayTrace. При смене каталога
сверьте новый ID. Обновите свою регистрацию, если ID изменился.

Для удаления отключите или удалите DayTrace в `chrome://extensions/`. Удаление
расширения закрывает Port, а манифест Host и ключ реестра удаляются отдельно.
В PowerShell выполните запросы к обоим представлениям. Для
созданной выше записи укажите `/reg:64`. При установке в другом представлении
используйте его только после сверки владельца. Удалите значение по умолчанию
своего ключа и свой манифест. Если адрес отличается от `$manifestPath`,
остановитесь. Следующий фрагмент выполняет сверку перед удалением.

```powershell
$templatePath = '.\contracts\native-messaging\windows-host.template.json'
$config = Get-Content -Raw -LiteralPath $templatePath | ConvertFrom-Json
$hostName = $config.name
$manifestPath = Join-Path $env:LOCALAPPDATA "DayTrace\NativeMessagingHosts\$hostName.json"
$registryPath = "HKCU\Software\Google\Chrome\NativeMessagingHosts\$hostName"
$subKey = $registryPath.Substring(5)
reg.exe query $registryPath /ve /reg:32
reg.exe query $registryPath /ve /reg:64

$root = [Microsoft.Win32.RegistryKey]::OpenBaseKey(
    [Microsoft.Win32.RegistryHive]::CurrentUser, [Microsoft.Win32.RegistryView]::Registry64)
try {
    $key = $root.OpenSubKey($subKey)
    if ($null -eq $key) { throw 'Registration is already absent' }
    try { $registeredManifest = $key.GetValue('') } finally { $key.Dispose() }
    if ($registeredManifest -ine $manifestPath) { throw 'Refusing to remove a foreign registration' }

    $item = Get-Item -LiteralPath $manifestPath -ErrorAction Stop
    if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Expected a regular manifest file'
    }
    $existing = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
    if ($existing.name -cne $hostName -or $existing.description -cne $config.description -or $existing.type -cne 'stdio') {
        throw 'Refusing to remove a foreign manifest'
    }
    reg.exe delete $registryPath /ve /f /reg:64
    if ($LASTEXITCODE -ne 0) { throw 'Could not unregister the host' }
    Remove-Item -LiteralPath $manifestPath
} finally {
    $root.Dispose()
}
```

Удаление затрагивает точное значение, а соседние ключи и publish-каталог
сохраняются. Обновите расширение, чтобы закрыть текущий Port.

## Сценарий сквозной проверки после появления C#-компонентов

1. Запустите `dotnet run --project .\src\DayTrace.Desktop\DayTrace.Desktop.csproj`
   или сборку Desktop от команды. Убедитесь по её диагностике, что приёмник
   локального IPC готов. Текущий каркас открывает окно истории без живого приёмника.
2. Откройте Chrome и обновите DayTrace. Убедитесь, что родитель BrowserHost —
   Chrome, а exe расположен по пути production-манифеста. В консоли worker
   проверьте `Handshake completed`, `State synchronized` и
   `Activity event acknowledged` при следующей смене вкладки. Popup должен
   показать «BrowserHost подключён». Проверяйте доступность Desktop отдельно
   по его диагностике и полученному синтетическому контексту.
3. Откройте GitHub и YouTube или синтетические HTTP(S) страницы. Переключите
   вкладки, домен, заголовок и окна. Перейдите в IDE и вернитесь в Chrome.
   Сверьте системный foreground с полученным снимком. Смена только заголовка
   обновляет метаданные. Две подсистемы не начисляют время параллельно.
4. В popup нажмите **Приостановить отслеживание** и смените вкладку. Новые
   браузерные метаданные не должны поступать. Нажмите **Возобновить
   отслеживание** и проверьте обновлённый снимок. Сверните Chrome, откройте
   служебную страницу, закройте активную вкладку и
   последнее окно. Старый сайт должен исчезать из текущей детализации.
   Проверьте, что инкогнито не передаёт заголовок, домен или идентификаторы вкладки.
5. Закройте Desktop при открытом Chrome. Ожидайте `desktop_unavailable` или
   закрытие Port при потере IPC. Запустите Desktop, смените вкладку до
   следующего alarm и проверьте свежий resync. Если попытки исчерпаны, обновите
   расширение после восстановления Desktop.
6. Завершите именно тестируемый BrowserHost из диспетчера задач после сверки
   пути и PID. Проверьте очищение старого контекста в Desktop и успешный новый
   handshake. Закройте Chrome и подтвердите EOF и снятие браузерного контекста.
7. Проверьте отдельные ошибки регистрации, неверную версию, отсутствие IPC
   и второй профиль. Используйте отдельные тестовые регистрации и синтетические
   данные. Сверьте поведение с [чек-листом интеграции](integration-checklist.md).

Эта последовательность подготовлена для Windows и ожидает выполнения.
