[CmdletBinding()]
param([ValidateSet('windows','vs18')][string]$Preset = 'windows')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if (-not (Get-Command cmake -ErrorAction SilentlyContinue)) { throw 'Install CMake and Visual Studio C++ build tools first.' }
Push-Location (Join-Path $root 'server-source')
try {
    & cmake --preset $Preset
    if ($LASTEXITCODE -ne 0) { throw 'CMake configure failed' }
    & cmake --build --preset $Preset --config Release
    if ($LASTEXITCODE -ne 0) { throw 'Server build failed' }
    foreach ($name in @('LemonadeServer.exe','lemonade.exe')) {
        $binary = @(Get-ChildItem -LiteralPath build -Filter $name -Recurse -File | Where-Object { $_.Directory.Name -eq 'Release' })
        if ($binary.Count -ne 1) { throw "Expected one Release build of $name; found $($binary.Count)" }
        Copy-Item -LiteralPath $binary[0].FullName -Destination (Join-Path $root "payload\bin\$name") -Force
    }
    Copy-Item -Path 'build\resources\*' -Destination (Join-Path $root 'payload\bin\resources') -Recurse -Force
} finally { Pop-Location }
& (Join-Path $PSScriptRoot 'Update-Manifest.ps1')
