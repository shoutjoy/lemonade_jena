[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
& (Join-Path $PSScriptRoot 'Update-Manifest.ps1')
New-Item -ItemType Directory -Path (Join-Path $root 'dist') -Force | Out-Null
$output = Join-Path $root 'dist\Lemonade_Jena-1.0.0.zip'
$entries = @('Setup.cmd','Install.ps1','Start.ps1','Restore.ps1','install.sh','README.md','AGENTS.md','LICENSE','NOTICE.md','manifest.json','scripts','tests','payload','source','server-source','.gitignore','.gitattributes','.github','.cursor') |
    ForEach-Object { Join-Path $root $_ }
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$files = @($entries | ForEach-Object {
    if (Test-Path -LiteralPath $_ -PathType Container) { Get-ChildItem -LiteralPath $_ -File -Recurse -Force }
    else { Get-Item -LiteralPath $_ -Force }
} | Where-Object { $_.FullName.Substring($root.Length + 1) -notmatch '(^|\\)(node_modules|target|dist|build|test-results|playwright-report|\.git)(\\|$)' })
if (Test-Path -LiteralPath $output) { Remove-Item -LiteralPath $output -Force }
$archive = [IO.Compression.ZipFile]::Open($output, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in $files) {
        $name = $file.FullName.Substring($root.Length + 1).Replace('\','/')
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $name, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $archive.Dispose() }
Get-FileHash -LiteralPath $output -Algorithm SHA256 | Format-List
