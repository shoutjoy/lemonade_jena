param([Parameter(Mandatory)][string]$Python)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$state = Join-Path $root '.sync-state'
New-Item -ItemType Directory -Path $state -Force | Out-Null
$log = Join-Path $state 'sync.log'
if ((Test-Path $log) -and (Get-Item $log).Length -gt 5MB) { Move-Item -LiteralPath $log -Destination "$log.previous" -Force }
"$(Get-Date -Format o) Sync started" | Out-File $log -Append -Encoding utf8
& $Python (Join-Path $PSScriptRoot 'auto_sync.py') 2>&1 | Out-File $log -Append -Encoding utf8
exit $LASTEXITCODE
