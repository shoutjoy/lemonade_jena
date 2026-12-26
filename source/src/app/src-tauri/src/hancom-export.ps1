$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$hwp = $null
try {
    $text = [IO.File]::ReadAllText($env:LEMONADE_DOCUMENT_INPUT, [Text.Encoding]::UTF8)
    $hwp = New-Object -ComObject HWPFrame.HwpObject
    $hwp.XHwpWindows.Item(0).Visible = $false
    if ($text.Length -gt 0 -and -not $hwp.SetTextFile($text, 'UNICODE', '')) { throw 'Hancom could not import document text.' }
    $encoded = $hwp.GetTextFile($env:LEMONADE_DOCUMENT_FORMAT, '')
    if ([string]::IsNullOrWhiteSpace($encoded)) { throw 'Hancom could not export the requested format.' }
    $bytes = [Convert]::FromBase64String($encoded)
    $hwp.Clear(1)
    if (-not $hwp.SetTextFile($encoded, $env:LEMONADE_DOCUMENT_FORMAT, '')) { throw 'Hancom could not reload the generated document.' }
    $restored = $hwp.GetTextFile('UNICODE', '')
    $expected = $text.Replace("`r`n", "`n").TrimEnd("`r", "`n")
    if ($restored.Replace("`r`n", "`n").TrimEnd("`r", "`n") -cne $expected) { throw 'Hancom document text did not survive conversion.' }
    [IO.File]::WriteAllBytes($env:LEMONADE_DOCUMENT_OUTPUT, $bytes)
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($null -ne $hwp) {
        try { $hwp.Clear(1); $hwp.Quit() } catch {}
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($hwp)
    }
}
