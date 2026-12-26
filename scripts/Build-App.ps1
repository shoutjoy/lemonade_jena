[CmdletBinding()]
param([switch]$SkipDependencyInstall)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
foreach ($command in @('node','npm.cmd','cargo')) { if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "Required: $command" } }
& (Join-Path $PSScriptRoot 'Build-Bridge.ps1')
Push-Location (Join-Path $root 'source\src\app')
try {
    if (-not $SkipDependencyInstall) {
        & npm.cmd ci
        if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    }
    & npm.cmd run typecheck
    if ($LASTEXITCODE -ne 0) { throw 'TypeScript check failed' }
    & npm.cmd run build:nobundle
    if ($LASTEXITCODE -ne 0) { throw 'App build failed' }
    Copy-Item -LiteralPath 'src-tauri\target\release\lemonade-app.exe' -Destination (Join-Path $root 'payload\app\lemonade-app.exe') -Force
} finally { Pop-Location }
& (Join-Path $PSScriptRoot 'Update-Manifest.ps1')
