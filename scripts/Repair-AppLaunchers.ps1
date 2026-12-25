[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string]$InstallDirectory,
    [string[]]$ShortcutDirectories,
    [switch]$NoStart
)
. (Join-Path $PSScriptRoot 'Common.ps1')
$InstallDirectory = [IO.Path]::GetFullPath($InstallDirectory).TrimEnd('\')
$currentApp = Get-SafePath $InstallDirectory 'app\lemonade-app.exe'
if (-not (Test-Path -LiteralPath $currentApp -PathType Leaf)) { throw "Current app is missing: $currentApp" }
$legacyApp = Get-SafePath $InstallDirectory 'chat-save-addon\lemonade-app.exe'
if (-not $PSBoundParameters.ContainsKey('ShortcutDirectories')) {
    $ShortcutDirectories = @(
        [Environment]::GetFolderPath('Desktop'),
        [Environment]::GetFolderPath('StartMenu'),
        (Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar')
    )
}
$repairs = @()
$shell = New-Object -ComObject WScript.Shell
foreach ($directory in @($ShortcutDirectories | Select-Object -Unique)) {
    if (-not $directory -or -not (Test-Path -LiteralPath $directory)) { continue }
    foreach ($file in @(Get-ChildItem -LiteralPath $directory -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue)) {
        $link = $shell.CreateShortcut($file.FullName)
        if ($link.TargetPath -and [IO.Path]::GetFullPath($link.TargetPath) -eq $legacyApp) {
            $repairs += $file.FullName
        }
    }
}
$legacyExists = Test-Path -LiteralPath $legacyApp -PathType Leaf
$replaceLegacy = $legacyExists -and (Get-LemonadeHash $legacyApp) -ne (Get-LemonadeHash $currentApp)
$legacyProcesses = @(Get-Process -Name lemonade-app -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $legacyApp })
if (-not $replaceLegacy -and -not $repairs.Count -and -not $legacyProcesses.Count) {
    Write-Output 'App launch paths already current.'
    return
}
if (-not $PSCmdlet.ShouldProcess($InstallDirectory, 'Back up and repair legacy Lemonade app launch paths')) { return }
$backup = Join-Path $InstallDirectory ('jena-backups\launcher-repair-' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $backup -Force | Out-Null
if ($replaceLegacy) { Copy-Item -LiteralPath $legacyApp -Destination (Join-Path $backup 'legacy-lemonade-app.exe') }
$linkStates = @()
for ($index = 0; $index -lt $repairs.Count; $index++) {
    $saved = Join-Path $backup ("shortcut-$index.lnk")
    Copy-Item -LiteralPath $repairs[$index] -Destination $saved
    $linkStates += [pscustomobject]@{ path = $repairs[$index]; backup = $saved }
}
[pscustomobject]@{ currentApp = $currentApp; legacyApp = $legacyApp; replacedLegacy = $replaceLegacy; shortcuts = $linkStates } |
    ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $backup 'state.json') -Encoding UTF8
try {
    foreach ($process in $legacyProcesses) { Stop-Process -Id $process.Id -Force; $process.WaitForExit(15000) | Out-Null }
    if ($replaceLegacy) {
        Copy-Item -LiteralPath $currentApp -Destination $legacyApp -Force
        if ((Get-LemonadeHash $legacyApp) -ne (Get-LemonadeHash $currentApp)) { throw 'Legacy app checksum mismatch' }
    }
    foreach ($path in $repairs) {
        $link = $shell.CreateShortcut($path)
        $link.TargetPath = $currentApp
        $link.WorkingDirectory = Split-Path $currentApp -Parent
        $link.IconLocation = "$currentApp,0"
        $link.Save()
    }
} catch {
    if ($replaceLegacy) { Copy-Item -LiteralPath (Join-Path $backup 'legacy-lemonade-app.exe') -Destination $legacyApp -Force }
    foreach ($entry in $linkStates) { Copy-Item -LiteralPath $entry.backup -Destination $entry.path -Force }
    throw
}
Write-Output "Repaired shortcuts: $($repairs.Count)"
Write-Output "Backup: $backup"
if (-not $NoStart -and $legacyProcesses.Count) {
    Start-Process -FilePath $currentApp -WorkingDirectory (Split-Path $currentApp -Parent) -WindowStyle Hidden
}
