[CmdletBinding(SupportsShouldProcess)]
param([Parameter(Mandatory)][string]$BackupDirectory)
. (Join-Path $PSScriptRoot 'scripts\Common.ps1')
$BackupDirectory = (Resolve-Path -LiteralPath $BackupDirectory).Path
$state = Get-Content -LiteralPath (Join-Path $BackupDirectory 'state.json') -Raw | ConvertFrom-Json
foreach ($file in @($state.files)) {
    $null = Get-SafePath $state.installDirectory $file.path
    if ($file.existed -and -not (Test-Path -LiteralPath (Get-SafePath (Join-Path $BackupDirectory 'files') $file.path))) { throw "Missing backup: $($file.path)" }
}
if (-not $PSCmdlet.ShouldProcess($state.installDirectory, 'Stop Lemonade and restore files and startup from backup')) { return }
Stop-LemonadeAt $state.installDirectory
Restore-LemonadeFiles $state $BackupDirectory
Write-Output "Restored: $($state.installDirectory). Run Start.ps1 to restart."
