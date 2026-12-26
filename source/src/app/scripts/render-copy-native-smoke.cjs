const { chromium, expect } = require('@playwright/test');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../..');
const evidence = path.join(root, '.test-work/render-copy');
fs.mkdirSync(evidence, { recursive: true });

(async () => {
  let browser, child;
  try {
    const port = 9251;
    child = spawn(process.env.LEMONADE_COPY_EXE || path.join(root, 'payload/app/lemonade-app.exe'), [], { windowsHide: true, stdio: 'ignore', env: {
      ...process.env, WEBVIEW2_USER_DATA_FOLDER: path.join(evidence, `native-profile-${Date.now()}`),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --enable-automation`,
    } });
    for (let attempt = 0; attempt < 60; attempt++) {
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(browser, 'Close the existing Lemonade app before the native clipboard test');
    const page = browser.contexts()[0].pages()[0];
    await page.waitForURL(/tauri\.localhost/);
    await page.waitForFunction(() => !!window.__TAURI_INTERNALS__);
    const markdown = '### Native 제목😀\n\n**굵은 내용**\n\n| 항목 | 내용 |\n| --- | --- |\n| 검증 | 한글😀 |';
    await page.evaluate(markdown => {
      const fixture = { id: 'native-render-copy', title: '복사 검증', updatedAt: Date.now(), model: null, messages: [{ role: 'user', content: '복사 검증' }, { role: 'assistant', content: markdown }] };
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
    }, markdown);
    await page.reload();
    const answer = page.locator('.message--assistant').last();
    await expect(answer.locator('.message__body > .message__content table')).toBeVisible();
    const readText = () => page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:clipboard-manager|read_text'));
    await answer.getByRole('button', { name: 'MD Copy', exact: true }).click();
    await expect.poll(async () => (await readText()).replace(/\r\n/g, '\n')).toBe(markdown);
    await answer.getByRole('button', { name: 'Render Copy', exact: true }).click();
    await expect.poll(readText).toContain('항목\t내용');
    assert.ok(!(await readText()).includes('###'));
    const clipboardFile = path.join(evidence, 'native-clipboard.json');
    const inspect = `import ctypes, json, sys, time
from ctypes import wintypes as w
from pathlib import Path
out=Path(sys.argv[1])
try:
 u=ctypes.windll.user32;k=ctypes.windll.kernel32
 u.OpenClipboard.argtypes=[w.HWND];u.GetClipboardData.argtypes=[w.UINT];u.GetClipboardData.restype=w.HANDLE
 u.RegisterClipboardFormatW.argtypes=[w.LPCWSTR];u.RegisterClipboardFormatW.restype=w.UINT
 k.GlobalLock.argtypes=[w.HANDLE];k.GlobalLock.restype=ctypes.c_void_p
 k.GlobalUnlock.argtypes=[w.HANDLE];k.GlobalSize.argtypes=[w.HANDLE];k.GlobalSize.restype=ctypes.c_size_t
 for attempt in range(20):
  if u.OpenClipboard(None): break
  time.sleep(.05)
 else: raise RuntimeError('clipboard is locked')
 try:
  h=u.GetClipboardData(u.RegisterClipboardFormatW('HTML Format'))
  if not h: raise RuntimeError('Windows HTML Format is missing')
  p=k.GlobalLock(h)
  if not p: raise RuntimeError('cannot read HTML Format')
  try: html=ctypes.string_at(p,k.GlobalSize(h)).split(bytes([0]),1)[0].decode('utf-8')
  finally: k.GlobalUnlock(h)
  out.write_text(json.dumps({'html':html},ensure_ascii=False),encoding='utf-8')
 finally: u.CloseClipboard()
except Exception as error:
 out.write_text(json.dumps({'error':str(error)}),encoding='utf-8');sys.exit(1)
`;
    const inspected = spawnSync('pythonw.exe', ['-c', inspect, clipboardFile], { windowsHide: true });
    const clipboard = JSON.parse(fs.readFileSync(clipboardFile, 'utf8'));
    assert.equal(inspected.status, 0, clipboard.error);
    const bytes = Buffer.from(clipboard.html, 'utf8');
    const start = Number(/StartFragment:(\d+)/.exec(clipboard.html)?.[1]);
    const end = Number(/EndFragment:(\d+)/.exec(clipboard.html)?.[1]);
    assert.ok(start >= 0 && end > start && end <= bytes.length, 'CF_HTML must use valid UTF-8 byte offsets');
    const fragment = bytes.subarray(start, end).toString('utf8');
    assert.match(fragment, /Native 제목😀/); assert.match(fragment, /<table/); assert.match(fragment, /<strong/);
    await page.screenshot({ path: path.join(evidence, 'native-render-copy.png') });
    console.log('native clipboard passed: installed Render Copy, Markdown copy, Windows HTML Format, UTF-8 fragment offsets, Korean/emoji, table/bold and plain-text alternate');
  } finally { await browser?.close(); child?.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
