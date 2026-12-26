[CmdletBinding(SupportsShouldProcess)]
param([string]$InstallDirectory, [switch]$NoStartup, [switch]$NoStart,
    [string]$StartupDirectory = [Environment]::GetFolderPath('Startup'), [switch]$AllowDowngrade)
. (Join-Path $PSScriptRoot 'scripts\Common.ps1')

$detected = @(Find-LemonadeInstallation)
if (-not $InstallDirectory) {
    if ($detected.Count -gt 1) { throw "Multiple installations found. Choose -InstallDirectory: $($detected -join ', ')" }
    if ($detected.Count -eq 1) { $InstallDirectory = $detected[0] }
    else { $InstallDirectory = Join-Path $env:LOCALAPPDATA 'lemonade_server' }
}
$InstallDirectory = [IO.Path]::GetFullPath($InstallDirectory).TrimEnd('\')
$payload = Join-Path $PSScriptRoot 'payload'
if ($InstallDirectory -eq $PSScriptRoot -or $InstallDirectory.StartsWith($payload + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose an installation directory separate from the distribution files.'
}
$manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw | ConvertFrom-Json
$seen = @{}
foreach ($file in @($manifest.files)) {
    $source = Get-SafePath $payload $file.path
    $null = Get-SafePath $InstallDirectory $file.path
    if ($seen.ContainsKey($file.path)) { throw "Duplicate payload path: $($file.path)" }
    $seen[$file.path] = $true
    if ((Get-LemonadeHash $source) -ne $file.sha256) {
        throw "Payload checksum mismatch: $($file.path)"
    }
}
foreach ($required in @('app\lemonade-app.exe','bin\LemonadeServer.exe','bin\lemonade.exe')) {
    if (-not $seen.ContainsKey($required)) { throw "Missing payload: $required" }
}
$existingServer = Join-Path $InstallDirectory 'bin\LemonadeServer.exe'
if ((Test-Path -LiteralPath $existingServer) -and -not $AllowDowngrade) {
    $existingVersion = (Get-Item -LiteralPath $existingServer).VersionInfo.FileVersion
    if ($existingVersion -and ([version]$existingVersion -gt [version]$manifest.serverVersion)) {
        throw "Installed server $existingVersion is newer than bundled $($manifest.serverVersion). Rebuild the payload or explicitly choose -AllowDowngrade."
    }
}
$startup = $StartupDirectory
if (-not $NoStartup -and -not $startup) { throw 'Cannot locate current user Startup folder.' }
$plan = [ordered]@{ installDirectory = $InstallDirectory; detected = $detected; startup = (-not $NoStartup); start = (-not $NoStart); files = $manifest.files.Count }
$plan | ConvertTo-Json | Write-Output
if (-not $PSCmdlet.ShouldProcess($InstallDirectory, 'Back up, upgrade Lemonade, and configure requested startup')) { return }

$backup = Join-Path $InstallDirectory ('jena-backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss-fff') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path (Join-Path $backup 'files') -Force | Out-Null
$fileStates = @()
foreach ($file in @($manifest.files)) {
    $target = Get-SafePath $InstallDirectory $file.path
    $exists = Test-Path -LiteralPath $target -PathType Leaf
    if ($exists) {
        $saved = Get-SafePath (Join-Path $backup 'files') $file.path
        New-Item -ItemType Directory -Path (Split-Path $saved -Parent) -Force | Out-Null
        Copy-Item -LiteralPath $target -Destination $saved
    }
    $fileStates += [pscustomobject]@{ path = $file.path; existed = $exists }
}
$links = @()
if (-not $NoStartup) {
    New-Item -ItemType Directory -Path $startup -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $backup 'shortcuts') -Force | Out-Null
    foreach ($name in @('Lemonade Jena Server.lnk','Lemonade Jena App.lnk')) {
        $target = Join-Path $startup $name
        $exists = Test-Path -LiteralPath $target
        if ($exists) { Copy-Item -LiteralPath $target -Destination (Join-Path $backup "shortcuts\$name") }
        $links += [pscustomobject]@{ name = $name; existed = $exists }
    }
}
$bridgeRegistrations = @()
foreach ($browser in @('Google\Chrome', 'Microsoft\Edge')) {
    $key = "HKCU:\Software\$browser\NativeMessagingHosts\com.lemonade.jena.bridge"
    $existed = Test-Path -LiteralPath $key
    $value = if ($existed) { (Get-Item -LiteralPath $key).GetValue('') } else { $null }
    $bridgeRegistrations += [pscustomobject]@{ browser = $browser; existed = $existed; value = $value }
}
$state = [pscustomobject]@{ installDirectory = $InstallDirectory; startupDirectory = $startup; files = $fileStates; shortcuts = $links; bridgeRegistrations = $bridgeRegistrations; createdAt = (Get-Date -Format o) }
$state | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $backup 'state.json') -Encoding UTF8
try {
    $bridgeFolder = Join-Path $InstallDirectory 'bridge'
    New-Item -ItemType Directory -Path $bridgeFolder -Force | Out-Null
    New-Item -ItemType File -Path (Join-Path $bridgeFolder '.maintenance') -Force | Out-Null
    Stop-LemonadeAt $InstallDirectory
    foreach ($file in @($manifest.files)) {
        $target = Get-SafePath $InstallDirectory $file.path
        New-Item -ItemType Directory -Path (Split-Path $target -Parent) -Force | Out-Null
        Copy-Item -LiteralPath (Get-SafePath $payload $file.path) -Destination $target -Force
        if ((Get-LemonadeHash $target) -ne $file.sha256) { throw "Installed checksum mismatch: $($file.path)" }
    }
    & (Join-Path $PSScriptRoot 'scripts\Install-Bridge.ps1') -InstallDirectory $InstallDirectory
    if (-not $NoStartup) {
        $shell = New-Object -ComObject WScript.Shell
        foreach ($entry in @(@('Lemonade Jena Server.lnk','bin\LemonadeServer.exe'), @('Lemonade Jena App.lnk','app\lemonade-app.exe'))) {
            $link = $shell.CreateShortcut((Join-Path $startup $entry[0]))
            $link.TargetPath = Join-Path $InstallDirectory $entry[1]
            $link.WorkingDirectory = Split-Path $link.TargetPath -Parent
            $link.Description = 'Lemonade Jena - current user logon'
            $link.Save()
        }
    }
} catch {
    $failure = $_
    Restore-LemonadeFiles $state $backup
    throw "Upgrade failed; original files and startup restored. $failure"
} finally {
    $maintenance = Join-Path $InstallDirectory 'bridge\.maintenance'
    if (Test-Path -LiteralPath $maintenance) { Remove-Item -LiteralPath $maintenance -Force }
}
Write-Output "Installed: $InstallDirectory"
Write-Output "Restore backup: $backup"
& (Join-Path $PSScriptRoot 'scripts\Repair-AppLaunchers.ps1') -InstallDirectory $InstallDirectory -NoStart
if (-not $NoStart) { & (Join-Path $PSScriptRoot 'Start.ps1') -InstallDirectory $InstallDirectory }
