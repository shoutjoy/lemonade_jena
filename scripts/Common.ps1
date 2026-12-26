Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Get-LemonadeHash([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    try { (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
    finally { $stream.Dispose() }
}

function Get-SafePath([string]$Root, [string]$Relative) {
    $base = [IO.Path]::GetFullPath($Root).TrimEnd('\') + '\'
    $path = [IO.Path]::GetFullPath((Join-Path $base $Relative))
    if ([IO.Path]::IsPathRooted($Relative) -or -not $path.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unsafe relative path: $Relative"
    }
    return $path
}

function Find-LemonadeInstallation {
    $candidates = [Collections.Generic.List[string]]::new()
    foreach ($root in @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if ($root) {
            $candidates.Add((Join-Path $root 'lemonade_server'))
            $candidates.Add((Join-Path $root 'Lemonade Server'))
        }
    }
    foreach ($key in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*')) {
        foreach ($entry in @(Get-ItemProperty -Path $key -ErrorAction SilentlyContinue)) {
            if ($entry.PSObject.Properties['DisplayName'] -and $entry.DisplayName -match 'Lemonade' -and
                $entry.PSObject.Properties['InstallLocation'] -and $entry.InstallLocation) {
                $candidates.Add([string]$entry.InstallLocation)
            }
        }
    }
    foreach ($name in @('lemonade.exe', 'lemonade-server.exe', 'LemonadeServer.exe')) {
        $command = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($command) { $candidates.Add((Split-Path (Split-Path $command.Source -Parent) -Parent)) }
    }
    foreach ($process in @(Get-Process -Name 'LemonadeServer', 'lemonade-app' -ErrorAction SilentlyContinue)) {
        if ($process.Path) { $candidates.Add((Split-Path (Split-Path $process.Path -Parent) -Parent)) }
    }
    $startup = [Environment]::GetFolderPath('Startup')
    if ($startup -and (Test-Path -LiteralPath $startup)) {
        $shell = New-Object -ComObject WScript.Shell
        foreach ($link in @(Get-ChildItem -LiteralPath $startup -Filter '*.lnk')) {
            $target = $shell.CreateShortcut($link.FullName).TargetPath
            if ($target -match '\\(LemonadeServer|lemonade-app)\.exe$') {
                $candidates.Add((Split-Path (Split-Path $target -Parent) -Parent))
            }
        }
    }
    @($candidates | Select-Object -Unique | Where-Object {
        (Test-Path -LiteralPath (Join-Path $_ 'bin\LemonadeServer.exe')) -or
        (Test-Path -LiteralPath (Join-Path $_ 'bin\lemonade-server.exe'))
    })
}

function Stop-LemonadeAt([string]$Root) {
    $prefix = [IO.Path]::GetFullPath($Root).TrimEnd('\') + '\'
    foreach ($process in @(Get-Process -Name 'lemonade-app','LemonadeServer','lemonade-server','LemonadeBridge' -ErrorAction SilentlyContinue)) {
        if ($process.Path -and $process.Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
            Stop-Process -Id $process.Id -Force -ErrorAction Stop
            $process.WaitForExit(15000) | Out-Null
        }
    }
}

function Restore-LemonadeFiles($State, [string]$BackupDirectory) {
    foreach ($file in @($State.files)) {
        $target = Get-SafePath $State.installDirectory $file.path
        if ($file.existed) {
            $saved = Get-SafePath (Join-Path $BackupDirectory 'files') $file.path
            New-Item -ItemType Directory -Path (Split-Path $target -Parent) -Force | Out-Null
            Copy-Item -LiteralPath $saved -Destination $target -Force
        } elseif (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Force }
    }
    foreach ($link in @($State.shortcuts)) {
        $target = Get-SafePath $State.startupDirectory $link.name
        if ($link.existed) {
            Copy-Item -LiteralPath (Get-SafePath (Join-Path $BackupDirectory 'shortcuts') $link.name) -Destination $target -Force
        } elseif (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Force }
    }
    if ($State.PSObject.Properties.Name -contains 'bridgeRegistrations') {
        foreach ($entry in @($State.bridgeRegistrations)) {
            if ($entry.browser -notin @('Google\Chrome', 'Microsoft\Edge')) { throw 'Invalid browser registration backup.' }
            $key = "HKCU:\Software\$($entry.browser)\NativeMessagingHosts\com.lemonade.jena.bridge"
            if ($entry.existed) {
                New-Item -Path $key -Force | Out-Null
                if ($null -eq $entry.value) { (Get-Item -LiteralPath $key).DeleteValue('', $false) }
                else { Set-Item -LiteralPath $key -Value $entry.value }
            } elseif (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Force }
        }
    }
}
