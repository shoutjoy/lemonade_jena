[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw '.NET Framework 4.x C# compiler is required.' }
$output = Join-Path $root 'payload\bridge'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$bridgeExecutable = Join-Path $output 'LemonadeBridge.exe'
Get-Process -Name LemonadeBridge -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $bridgeExecutable } | Stop-Process
$sources = @(Get-ChildItem -LiteralPath (Join-Path $root 'source\src\app\bridge') -Filter '*.cs' | ForEach-Object FullName)
& $compiler /nologo /utf8output /codepage:65001 /optimize+ /target:winexe /platform:x64 "/out:$output\LemonadeBridge.exe" /r:Microsoft.CSharp.dll "/r:$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\WPF\UIAutomationClient.dll" "/r:$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\WPF\UIAutomationTypes.dll" "/r:$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\WPF\WindowsBase.dll" /r:System.Web.Extensions.dll /r:System.Xml.dll $sources
if ($LASTEXITCODE -ne 0) { throw 'Document bridge compilation failed.' }
$extension = Join-Path $root 'source\src\app\bridge\browser-extension'
Copy-Item -LiteralPath $extension -Destination $output -Recurse -Force
$id = [IO.File]::ReadAllText((Join-Path $root 'source\src\app\bridge\extension-id.txt')).Trim()
[IO.File]::WriteAllText((Join-Path $output 'extension-id.txt'), $id + "`n", (New-Object Text.UTF8Encoding $false))
$hostManifest = [ordered]@{ name = 'com.lemonade.jena.bridge'; description = 'Lemonade local document bridge'; path = 'LemonadeBridge.exe'; type = 'stdio'; allowed_origins = @("chrome-extension://$id/") } | ConvertTo-Json -Depth 4
[IO.File]::WriteAllText((Join-Path $output 'native-host.json'), $hostManifest, (New-Object Text.UTF8Encoding $false))
Write-Output 'Windows document bridge and browser extension built.' 
