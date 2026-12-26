$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$hwp = $null
try {
    $text = [IO.File]::ReadAllText($env:LEMONADE_DOCUMENT_INPUT, [Text.Encoding]::UTF8)
    $hwp = New-Object -ComObject HWPFrame.HwpObject
    $hwp.XHwpWindows.Item(0).Visible = $false
    if (-not $hwp.SetTextFile($text, 'UNICODE', '')) { throw 'Hancom could not import document text.' }
    if (-not $hwp.SaveAs($env:LEMONADE_DOCUMENT_OUTPUT, $env:LEMONADE_DOCUMENT_FORMAT, '')) { throw 'Hancom could not save the requested format.' }
    $hwp.Clear(1)
    if (-not $hwp.Open($env:LEMONADE_DOCUMENT_OUTPUT, $env:LEMONADE_DOCUMENT_FORMAT, '')) { throw 'Hancom could not reopen the generated document.' }
    $restored = $hwp.GetTextFile('UNICODE', '')
    $expected = $text.Replace("`r`n", "`n").TrimEnd("`r", "`n")
    if ($restored.Replace("`r`n", "`n").TrimEnd("`r", "`n") -cne $expected) { throw 'Hancom document text did not survive conversion.' }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
} finally {
    if ($null -ne $hwp) {
        try { $hwp.Clear(1); $hwp.Quit() } catch {}
        [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($hwp)
    }
}
