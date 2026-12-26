const { chromium } = require('playwright');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../..');
const evidence = path.join(root, '.test-work/native-file-formats');
fs.mkdirSync(evidence, { recursive: true });
const profile = path.join(evidence, `profile-${Date.now()}-${process.pid}`);
const port = Number(process.env.LEMONADE_SMOKE_CDP_PORT || 9238);
const fixture = { id: 'native-file-formats', title: '네이티브 파일 검증', updatedAt: 1000, model: null, messages: [
  { role: 'user', content: 'R, DOCX, HWP 생성 검증' },
  { role: 'assistant', content: '```R\nlibrary(ggplot2)\nx <- 1\n```\n```docx filename=report.docx\n한글 보고서 < & >\n둘째 줄\n```\n```hwp filename=report.hwp\n한글 보고서 < & >\n둘째 줄\n```' },
] };
(async () => {
  const child = spawn(path.join(root, 'payload/app/lemonade-app.exe'), [], { windowsHide: true, stdio: 'ignore', env: {
    ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --enable-automation`,
  } });
  let browser;
  try {
    for (let attempt = 0; attempt < 60; attempt++) {
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(browser, 'Close other Lemonade UI instances before this opt-in native test.');
    const session = await browser.newBrowserCDPSession();
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(args.some(arg => arg.toLowerCase().includes(profile.toLowerCase())), 'Expected isolated test profile');
    const page = browser.contexts()[0].pages()[0];
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.addInitScript(fixture => {
      const originalFetch = window.fetch.bind(window);
      window.fetch = (input, options) => new URL(String(input), location.href).pathname === '/restore_project'
        ? Promise.resolve(new Response('null', { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } })) : originalFetch(input, options);
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
      location.hash = '#/chat';
    }, fixture);
    await page.reload();
    await page.getByRole('button', { name: 'file-1.R 다운로드', exact: true }).waitFor();
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window);
      window.__formatDownloads = [];
      window.fetch = async (input, options) => {
        const url = new URL(String(input), location.href);
        if (url.hostname !== 'ipc.localhost' || decodeURIComponent(url.pathname.slice(1)) !== 'save_download') return originalFetch(input, options);
        window.__formatDownloads.push(JSON.parse(options.body));
        return new Response('true', { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } });
      };
    });
    const expected = ['file-1.R', 'report.docx', 'report.hwp', 'generated-code.zip'];
    for (let i = 0; i < expected.length; i++) {
      const label = i === 3 ? '코드·파일 ZIP 다운로드 (3)' : expected[i] + ' 다운로드';
      await page.getByRole('button', { name: label, exact: true }).click();
      await page.waitForFunction(count => window.__formatDownloads.length === count, i + 1, { timeout: 60000 });
      await page.getByRole('button', { name: label, exact: true }).waitFor({ state: 'visible' });
    }
    const downloads = await page.evaluate(() => window.__formatDownloads);
    assert.deepEqual(downloads.map(file => file.filename), expected);
    for (const file of downloads) fs.writeFileSync(path.join(evidence, file.filename), Buffer.from(file.bytes));
    assert.equal(Buffer.from(downloads[0].bytes).toString('utf8'), 'library(ggplot2)\nx <- 1\n');
    assert.equal(Buffer.from(downloads[2].bytes).subarray(0, 8).toString('hex'), 'd0cf11e0a1b11ae1');
    assert.ok(Buffer.from(downloads[2].bytes).includes(Buffer.from('HWP Document File')));
    const check = spawnSync('python', ['-c', 'import sys,pathlib,io,zipfile; from docx import Document; p=pathlib.Path(sys.argv[1]); z=zipfile.ZipFile(p/"generated-code.zip"); assert z.testzip() is None; assert z.namelist()==["file-1.R","report.docx","report.hwp"]; assert Document(p/"report.docx").paragraphs[0].text=="한글 보고서 < & >"; assert z.read("report.docx")== (p/"report.docx").read_bytes(); assert z.read("report.hwp").startswith(bytes.fromhex("d0cf11e0a1b11ae1"))', evidence], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr);
    await page.screenshot({ path: path.join(evidence, 'native-downloads.png'), fullPage: true });
    console.log('Native file formats passed: R names/UTF-8, real DOCX, real Hancom HWP round-trip, ZIP bytes. Only save dialogs were intercepted; document conversion used actual Tauri/Hancom.');
  } catch (error) {
    if (browser) { const page = browser.contexts()[0]?.pages()[0]; if (page) { await page.screenshot({ path: path.join(evidence, 'failure.png'), fullPage: true }).catch(() => {}); console.log('Native fixture diagnostics:', await page.evaluate(() => ({ url: location.href, storedFixture: localStorage.getItem('lemonade:active_conversation'), groups: [...document.querySelectorAll('[role=listbox]')].map(node => ({ name: node.getAttribute('aria-label'), options: node.querySelectorAll('[role=option]').length })) })).catch(() => null)); } }
    throw error;
  } finally {
    if (browser) await browser.close();
    child.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
