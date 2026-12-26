const { chromium, expect } = require('@playwright/test');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const root = path.resolve(__dirname, '../../../..');
const evidence = path.join(root, '.test-work/external-output');
fs.mkdirSync(evidence, { recursive: true });

(async () => {
  let nativeBrowser, targetBrowser, child;
  let devServer;
  const archives = [];
  try {
    const port = 9241;
    if (process.env.LEMONADE_OUTPUT_EXE?.includes(`${path.sep}debug${path.sep}`)) {
      devServer = http.createServer((req, res) => res.end('<!doctype html><title>Native output test</title>'));
      await new Promise((resolve, reject) => { devServer.once('error', reject); devServer.listen(9123, '127.0.0.1', resolve); });
    }
    child = spawn(process.env.LEMONADE_OUTPUT_EXE || path.join(root, 'payload/app/lemonade-app.exe'), [], { windowsHide: true, stdio: 'ignore', env: {
      ...process.env, WEBVIEW2_USER_DATA_FOLDER: path.join(evidence, `profile-${Date.now()}`),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --enable-automation`,
    } });
    for (let attempt = 0; attempt < 60; attempt++) {
      try { nativeBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(nativeBrowser, 'native WebView2 did not start');
    const app = nativeBrowser.contexts()[0].pages()[0];
    await app.waitForURL(/tauri\.localhost|localhost:9123/);
    await app.waitForFunction(() => !!window.__TAURI_INTERNALS__);
    const invoke = (command, args = {}) => app.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
    targetBrowser = await chromium.launch({ channel: 'chrome', headless: false });
    const target = await targetBrowser.newPage();
    await target.setContent('<title>Lemonade external output test</title><textarea aria-label="external input" rows="12" cols="70"></textarea><div contenteditable="true" aria-label="rich input"></div>');
    const editor = target.getByRole('textbox', { name: 'external input' });
    const capture = async (locator, offset = 10) => {
      await target.bringToFront();
      await locator.click();
      const bounds = await locator.boundingBox();
      const geometry = await target.evaluate(() => ({ width: outerWidth, border: (outerWidth - innerWidth) / 2, top: outerHeight - innerHeight - (outerWidth - innerWidth) / 2 }));
      const trace = path.join(evidence, `pointer-${Date.now()}.json`);
      const pointerCode = `import ctypes, json, sys, time
from ctypes import wintypes as w
from pathlib import Path
out = Path(sys.argv[2])
try:
 u=ctypes.windll.user32
 u.SetProcessDPIAware()
 handles=[]
 callback=ctypes.WINFUNCTYPE(w.BOOL,w.HWND,w.LPARAM)
 def visit(h,p):
  text=ctypes.create_unicode_buffer(1024)
  u.GetWindowTextW(h,text,1024)
  if text.value.startswith('Lemonade external output test'): handles.append(h)
  return True
 u.EnumWindows(callback(visit),0)
 if not handles: raise RuntimeError('test browser window not found')
 h=handles[0]
 for name in ['GetWindowRect','SetForegroundWindow','ShowWindow','SetWindowPos']:
  getattr(u,name).argtypes = {'GetWindowRect':[w.HWND,ctypes.POINTER(w.RECT)],'SetForegroundWindow':[w.HWND],'ShowWindow':[w.HWND,ctypes.c_int],'SetWindowPos':[w.HWND,w.HWND,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_int,w.UINT]}[name]
 r=w.RECT();u.GetWindowRect(h,ctypes.byref(r))
 data=json.loads(sys.argv[1]);g=data['geometry'];b=data['bounds']
 scale=(r.right-r.left)/g['width']
 x=round(r.left+scale*(g['border']+b['x']+data['offset']));y=round(r.top+scale*(g['top']+b['y']+10))
 u.ShowWindow(h,9);u.SetWindowPos(h,w.HWND(-1),0,0,0,0,0x43);u.SetForegroundWindow(h)
 u.SetCursorPos(x,y);u.mouse_event(2,0,0,0,0);u.mouse_event(4,0,0,0,0)
 u.SetWindowPos(h,w.HWND(-2),0,0,0,0,0x43)
 out.write_text(json.dumps({'x':x,'y':y}),encoding='utf-8')
except Exception as error:
 out.write_text(json.dumps({'error':str(error)}),encoding='utf-8')
 sys.exit(1)
`;
      const moved = spawnSync('pythonw.exe', ['-c', pointerCode, JSON.stringify({ geometry, bounds, offset }), trace], { windowsHide: true });
      const result = JSON.parse(fs.readFileSync(trace, 'utf8'));
      assert.equal(moved.status, 0, result.error);
      return invoke('capture_external_output');
    };
    await editor.fill('앞뒤');
    await editor.evaluate(node => { node.style.fontFamily = 'monospace'; node.style.fontSize = '16px'; });
    const selected = await capture(editor, 20);
    const insertionIndex = await editor.evaluate(node => node.selectionStart);
    assert.equal(insertionIndex, 1, 'the reserved click must be in the middle of existing text');
    const inserted = content => '앞뒤'.slice(0, insertionIndex) + content + '앞뒤'.slice(insertionIndex);
    await editor.evaluate(node => node.setSelectionRange(0, 0));
    assert.match(selected.title, /Lemonade external output test/);
    assert.equal(typeof selected.x, 'number'); assert.equal(typeof selected.y, 'number');
    await target.locator('[contenteditable]').evaluate(node => node.focus());
    const id = await invoke('begin_external_output', { targetId: selected.id });
    const archive = path.join(process.env.LOCALAPPDATA, 'lemonade_server/external-output', `${id}.json`);
    archives.push(archive);
    await invoke('plugin:window|set_focus', { label: 'main' });
    await invoke('write_external_output', { id, content: '한글😀\nfirst' });
    await expect(editor).toHaveValue(inserted('한글😀\nfirst'));
    assert.equal(JSON.parse(fs.readFileSync(archive, 'utf8')).content, '한글😀\nfirst');
    await invoke('write_external_output', { id, content: '한글😀\nfirst\n둘째 줄' });
    await expect(editor).toHaveValue(inserted('한글😀\nfirst\n둘째 줄'));
    await invoke('write_external_output', { id, content: '한글😀\nfirst\n둘째 줄' });
    await expect(editor).toHaveValue(inserted('한글😀\nfirst\n둘째 줄'));
    await invoke('plugin:window|set_focus', { label: 'main' });
    await assert.rejects(invoke('write_external_output', { id, content: '한글😀\nfirst\n둘째 줄blocked' }), /중단/);
    await expect(editor).toHaveValue(inserted('한글😀\nfirst\n둘째 줄'));
    await invoke('end_external_output', { id });
    await assert.rejects(invoke('begin_external_output', { targetId: selected.id }), /다시 지정/);
    const rich = target.locator('[contenteditable]');
    const selectedRich = await capture(rich);
    const richId = await invoke('begin_external_output', { targetId: selectedRich.id });
    archives.push(path.join(process.env.LOCALAPPDATA, 'lemonade_server/external-output', `${richId}.json`));
    await invoke('write_external_output', { id: richId, content: '문단 하나\n문단 둘😀' });
    await expect.poll(() => rich.innerText()).toBe('문단 하나\n문단 둘😀');
    await invoke('end_external_output', { id: richId });
    const changed = await capture(editor);
    await target.evaluate(() => { document.title = 'Changed document'; });
    await target.waitForTimeout(1000);
    const changedId = await invoke('begin_external_output', { targetId: changed.id });
    archives.push(path.join(process.env.LOCALAPPDATA, 'lemonade_server/external-output', `${changedId}.json`));
    await assert.rejects(invoke('write_external_output', { id: changedId, content: 'must not insert' }), /문서 또는 창 크기/);
    await invoke('end_external_output', { id: changedId });
    await target.screenshot({ path: path.join(evidence, 'native-browser-input.png') });
    console.log('native external output passed: textarea, contenteditable, Korean, emoji, newlines, deltas, deduplication, focus-change stop, reserved-point restoration after switching fields, one-use point, changed-document rejection');
  } finally {
    await targetBrowser?.close();
    await nativeBrowser?.close();
    child?.kill();
    devServer?.closeAllConnections();
    if (devServer) await new Promise(resolve => devServer.close(resolve));
    for (const archive of archives) if (fs.existsSync(archive)) fs.unlinkSync(archive);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
