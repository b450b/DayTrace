param(
    [string]$Destination = "$PSScriptRoot/../dist/windows",
    [ValidateSet("win-x64", "win-arm64")] [string]$Runtime = "win-x64"
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath "$PSScriptRoot/..").Path
$target = [System.IO.Path]::GetFullPath($Destination)
if ((Test-Path -LiteralPath $target) -and (Get-ChildItem -LiteralPath $target -Force | Select-Object -First 1)) {
    throw "Destination is not empty: $target"
}

dotnet publish "$root/src/DayTrace.Desktop" -c Release -r $Runtime --self-contained true -p:DebugType=None -p:DebugSymbols=false -o $target
if ($LASTEXITCODE -ne 0) { throw "Desktop publish failed." }

dotnet publish "$root/src/DayTrace.BrowserHost" -c Release -r $Runtime --self-contained true -p:PublishSingleFile=true -p:DebugType=None -p:DebugSymbols=false -o "$target/browser-host"
if ($LASTEXITCODE -ne 0) { throw "Browser host publish failed." }

npm --prefix "$root/extension" ci
if ($LASTEXITCODE -ne 0) { throw "Extension restore failed." }
npm --prefix "$root/extension" run build:prod
if ($LASTEXITCODE -ne 0) { throw "Extension build failed." }

Copy-Item -LiteralPath "$root/extension/dist-prod" -Destination "$target/extension" -Recurse
Copy-Item -LiteralPath "$root/docs/Windows-Quickstart.txt" -Destination "$target/Readme-first.txt"
Write-Output "DayTrace is ready at $target"
