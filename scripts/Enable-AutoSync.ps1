[CmdletBinding()]
param([switch]$Disable)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$canonical = 'C:\CusorApps\14_PCapp\Lemonade_Jena'
if ($root -ne $canonical) { throw "Run from the canonical development folder: $canonical" }
$name = 'Lemonade Jena GitHub AutoSync'
if ($Disable) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    return
}
$python = (Get-Command python -ErrorAction Stop).Source
$runner = Join-Path $PSScriptRoot 'Run-AutoSync.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $runner + '" -Python "' + $python + '"') -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 2)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Get-ScheduledTask -TaskName $name | Select-Object TaskName,State
