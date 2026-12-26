[CmdletBinding()]
param([Parameter(Mandatory)][string]$InstallDirectory)
$ErrorActionPreference = 'Stop'
$folder = Join-Path ([IO.Path]::GetFullPath($InstallDirectory)) 'bridge'
$manifest = Join-Path $folder 'native-host.json'
if (-not (Test-Path -LiteralPath (Join-Path $folder 'LemonadeBridge.exe'))) { throw 'Document bridge executable is missing.' }
if (-not (Test-Path -LiteralPath $manifest)) { throw 'Native Messaging manifest is missing.' }
foreach ($browser in @('Google\Chrome', 'Microsoft\Edge')) {
    $key = "HKCU:\Software\$browser\NativeMessagingHosts\com.lemonade.jena.bridge"
    New-Item -Path $key -Force | Out-Null
    Set-Item -LiteralPath $key -Value $manifest
}
Write-Output "Browser native host registered: $manifest"
Write-Output "Load the unpacked extension once from: $(Join-Path $folder 'browser-extension')"
