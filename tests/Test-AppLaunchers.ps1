$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$testRoot = Join-Path $root ('.test-work\launchers-' + [guid]::NewGuid().ToString('N'))
$app = Join-Path $testRoot 'app\lemonade-app.exe'
$legacy = Join-Path $testRoot 'chat-save-addon\lemonade-app.exe'
$links = Join-Path $testRoot 'shortcuts'
foreach ($directory in @((Split-Path $app -Parent),(Split-Path $legacy -Parent),$links)) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
[IO.File]::WriteAllText($app, 'new-app-fixture')
[IO.File]::WriteAllText($legacy, 'old-app-fixture')
$shell = New-Object -ComObject WScript.Shell
$shortcut = Join-Path $links 'old-app.lnk'
$link = $shell.CreateShortcut($shortcut); $link.TargetPath = $legacy; $link.WorkingDirectory = Split-Path $legacy -Parent; $link.Save()
$other = Join-Path $links 'other-app.lnk'
$link = $shell.CreateShortcut($other); $link.TargetPath = Join-Path $testRoot 'other.exe'; $link.Save()
$otherHash = (Get-FileHash -LiteralPath $other).Hash
& (Join-Path $root 'scripts\Repair-AppLaunchers.ps1') -InstallDirectory $testRoot -ShortcutDirectories @($links) -NoStart -WhatIf
if ([IO.File]::ReadAllText($legacy) -ne 'old-app-fixture') { throw 'WhatIf changed the legacy binary' }
& (Join-Path $root 'scripts\Repair-AppLaunchers.ps1') -InstallDirectory $testRoot -ShortcutDirectories @($links) -NoStart
if ((Get-FileHash -LiteralPath $app).Hash -ne (Get-FileHash -LiteralPath $legacy).Hash) { throw 'Legacy app was not upgraded' }
$fixed = $shell.CreateShortcut($shortcut)
if ($fixed.TargetPath -ne $app -or $fixed.WorkingDirectory -ne (Split-Path $app -Parent)) { throw 'Shortcut was not repaired' }
if ((Get-FileHash -LiteralPath $other).Hash -ne $otherHash) { throw 'Unrelated shortcut changed' }
$backups = @(Get-ChildItem -LiteralPath (Join-Path $testRoot 'jena-backups') -Directory)
if ($backups.Count -ne 1 -or [IO.File]::ReadAllText((Join-Path $backups[0].FullName 'legacy-lemonade-app.exe')) -ne 'old-app-fixture') { throw 'Backup missing' }
& (Join-Path $root 'scripts\Repair-AppLaunchers.ps1') -InstallDirectory $testRoot -ShortcutDirectories @($links) -NoStart
if (@(Get-ChildItem -LiteralPath (Join-Path $testRoot 'jena-backups') -Directory).Count -ne 1) { throw 'Repair was not idempotent' }
Write-Output 'Launcher repair: WhatIf, alias upgrade, exact-target shortcut repair, backup, unrelated shortcut preservation and idempotence passed.'
