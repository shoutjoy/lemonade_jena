[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
. (Join-Path $root 'scripts\Common.ps1')
function Assert($Condition, [string]$Message) { if (-not $Condition) { throw "FAIL: $Message" }; Write-Output "PASS: $Message" }
$work = Join-Path $root ('.test-work\' + [guid]::NewGuid().ToString('N'))
$target = Join-Path $work 'installed with spaces'
$startup = Join-Path $work 'startup'
New-Item -ItemType Directory -Path $work -Force | Out-Null

& (Join-Path $root 'Install.ps1') -InstallDirectory $target -StartupDirectory $startup -NoStart -WhatIf
Assert (-not (Test-Path -LiteralPath $target)) 'WhatIf creates no installation'
& (Join-Path $root 'Install.ps1') -InstallDirectory $target -StartupDirectory $startup -NoStart
$server = Join-Path $target 'bin\LemonadeServer.exe'
Assert (Test-Path -LiteralPath $server) 'fresh install includes server'
Assert ((Get-FileHash -LiteralPath $server).Hash -eq (Get-FileHash -LiteralPath (Join-Path $root 'payload\bin\LemonadeServer.exe')).Hash) 'installed server checksum'
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut((Join-Path $startup 'Lemonade Jena App.lnk'))
Assert ($link.TargetPath -eq (Join-Path $target 'app\lemonade-app.exe')) 'app startup target handles spaces'
$link = $shell.CreateShortcut((Join-Path $startup 'Lemonade Jena Server.lnk'))
Assert ($link.TargetPath -eq $server) 'server startup target'
$firstBackup = Get-ChildItem -LiteralPath (Join-Path $target 'jena-backups') -Directory | Select-Object -First 1
Set-Content -LiteralPath (Join-Path $target 'config.json') -Value '{"keep":true}'
Set-Content -LiteralPath (Join-Path $target 'app\lemonade-app.exe') -Value 'original-app-fixture'
$original = (Get-FileHash -LiteralPath (Join-Path $target 'app\lemonade-app.exe')).Hash
& (Join-Path $root 'Install.ps1') -InstallDirectory $target -StartupDirectory $startup -NoStart
$backup = Get-ChildItem -LiteralPath (Join-Path $target 'jena-backups') -Directory | Sort-Object Name -Descending | Select-Object -First 1
Assert ((Get-Content -LiteralPath (Join-Path $target 'config.json') -Raw).Contains('keep')) 'upgrade preserves user configuration'
& (Join-Path $root 'Restore.ps1') -BackupDirectory $backup.FullName
Assert ((Get-FileHash -LiteralPath (Join-Path $target 'app\lemonade-app.exe')).Hash -eq $original) 'restore returns exact previous app'
Assert (Test-Path -LiteralPath (Join-Path $startup 'Lemonade Jena Server.lnk')) 'restore preserves preexisting startup'

$global:LemonadeJenaTestFailure = @{ target = (Join-Path $target 'app\lemonade-app.exe'); enabled = $true }
function Get-FileHash {
    param($InputStream, [string]$Algorithm = 'SHA256')
    if ($global:LemonadeJenaTestFailure.enabled -and $InputStream.Name -eq $global:LemonadeJenaTestFailure.target) {
        $global:LemonadeJenaTestFailure.enabled = $false
        throw 'Injected post-copy checksum failure'
    }
    Microsoft.PowerShell.Utility\Get-FileHash -InputStream $InputStream -Algorithm $Algorithm
}
$failed = $false
try { & (Join-Path $root 'Install.ps1') -InstallDirectory $target -StartupDirectory $startup -NoStart }
catch { Write-Output "Injected failure result: $($_.Exception.Message)"; $failed = $_.Exception.Message -like '*original files and startup restored*' }
Remove-Item Function:\Get-FileHash
Remove-Variable -Name LemonadeJenaTestFailure -Scope Global
Assert $failed 'installation failure reports rollback'
Assert ((Get-FileHash -LiteralPath (Join-Path $target 'app\lemonade-app.exe')).Hash -eq $original) 'failed installation restores original bytes'

& (Join-Path $root 'Restore.ps1') -BackupDirectory $firstBackup.FullName
Assert (-not (Test-Path -LiteralPath $server)) 'fresh install restore removes newly introduced binaries'
Assert (-not (Test-Path -LiteralPath (Join-Path $startup 'Lemonade Jena App.lnk'))) 'fresh install restore removes introduced startup'
Assert (Test-Path -LiteralPath (Join-Path $target 'config.json')) 'restore keeps user data'
$rejected = $false
try { Get-SafePath $target '..\escape.exe' | Out-Null } catch { $rejected = $true }
Assert $rejected 'relative path traversal rejected'
Write-Output "Installer tests complete. Evidence: $work"
