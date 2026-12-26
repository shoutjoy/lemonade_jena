[CmdletBinding()]
param([ValidateSet('file','edit','hwp','word','documents','all')][string]$Adapter='all')
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$work=Join-Path $root '.test-work\bridge'
New-Item -ItemType Directory -Path $work -Force | Out-Null
$sources=@(Get-ChildItem -LiteralPath (Join-Path $root 'source\src\app\bridge') -Filter '*.cs' | ForEach-Object FullName)
$test=Join-Path $root 'source\src\app\bridge\tests\BridgeTests.cs'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /utf8output /codepage:65001 /target:exe /platform:x64 /main:BridgeTests "/out:$work\BridgeTests.exe" /r:Microsoft.CSharp.dll "/r:$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\WPF\UIAutomationClient.dll" "/r:$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\WPF\UIAutomationTypes.dll" "/r:$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\WPF\WindowsBase.dll" /r:System.Web.Extensions.dll /r:System.Xml.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll $sources $test
if($LASTEXITCODE -ne 0){throw 'Bridge test compilation failed'}
$arguments=@(); if($Adapter -ne 'all'){$arguments=@($Adapter)}
& "$work\BridgeTests.exe" @arguments
if($LASTEXITCODE -ne 0){throw 'Bridge adapter test failed'}
