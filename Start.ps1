[CmdletBinding()]
param([string]$InstallDirectory)
. (Join-Path $PSScriptRoot 'scripts\Common.ps1')
if (-not $InstallDirectory) {
    $found = @(Find-LemonadeInstallation)
    if ($found.Count -ne 1) { throw 'Specify -InstallDirectory when zero or multiple installations are found.' }
    $InstallDirectory = $found[0]
}
& (Join-Path $PSScriptRoot 'scripts\Repair-AppLaunchers.ps1') -InstallDirectory $InstallDirectory -NoStart
foreach ($relative in @('bin\LemonadeServer.exe', 'app\lemonade-app.exe')) {
    $executable = Get-SafePath $InstallDirectory $relative
    if (-not (Test-Path -LiteralPath $executable)) { throw "Not installed: $executable" }
    $running = @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($executable)) -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $executable })
    if (-not $running.Count) {
        Start-Process -FilePath $executable -WorkingDirectory (Split-Path $executable -Parent) -WindowStyle Hidden
    }
    if ($relative -like 'bin*') { Start-Sleep -Seconds 3 }
}
Write-Output "Started Lemonade server and app: $InstallDirectory"
