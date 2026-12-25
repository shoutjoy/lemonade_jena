const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../..');
const dist = path.resolve(__dirname, '../dist/renderer');
const evidence = path.join(root, '.test-work/code-workspace');
fs.mkdirSync(evidence, { recursive: true });
const files = [
  { name: 'src/main.py', content: '# 파이썬 파일\nprint("안녕")\n' },
  { name: 'app.js', content: 'document.body.dataset.executed = "yes";' },
  { name: 'index.html', content: '<!doctype html><html><head><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="theme.style"></head><body><h1>테스트 앱</h1><script src="app.js"></script><script>document.body.dataset.executed="yes"</script><iframe src="https://example.invalid"></iframe></body></html>' },
  { name: 'style.css', content: 'h1 { color: rgb(240, 20, 30); }' },
  { name: 'theme.style', content: 'h1 { font-size: 32px; }' },
  { name: 'readme.txt', content: '텍스트 문서를 볼 수 있습니다.' },
  { name: 'run.bat', content: '@echo off\r\necho Hello\r\n' },
];
const fixture = { id: 'code-workspace-test', title: '코드 작업실 검증', updatedAt: 1000, model: null, messages: [
  { role: 'user', content: '앱 파일을 만들어 주세요' },
  { role: 'assistant', content: '파일을 열어 보세요.', toolCalls: [{ name: 'create_download', args: '', result: 'ready', status: 'done', generatedFiles: files }] },
] };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const filename = path.resolve(dist, pathname === '/' ? 'index.html' : '.' + pathname);
  if (!filename.startsWith(dist + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2' })[path.extname(filename)] || 'application/octet-stream' });
  fs.createReadStream(filename).pipe(res);
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.evaluate(fixture => {
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^코드 작업실 검증,/ }).click();
    await page.getByRole('button', { name: '모든 파일 열기 (7)', exact: true }).click();
    const dialog = page.getByRole('region', { name: '코드 작업실', exact: true });
    await dialog.waitFor();
    await page.locator('.composer__input').fill('채팅과 Explorer를 함께 사용합니다.');
    assert.equal(await page.locator('.composer__input').inputValue(), '채팅과 Explorer를 함께 사용합니다.');
    await page.locator('.composer__input').fill('');
    await dialog.getByRole('button', { name: 'Explorer 접기', exact: true }).click();
    await dialog.getByRole('navigation', { name: '프로젝트 탐색기', exact: true }).waitFor({ state: 'hidden' });
    await dialog.getByRole('button', { name: 'Explorer 펼치기', exact: true }).click();
    await dialog.locator('summary[title="src"]').click();
    await dialog.locator('.code-workspace__file[title="src/main.py"]').waitFor();
    await dialog.getByRole('button', { name: '모든 폴더 접기', exact: true }).click();
    await dialog.locator('.code-workspace__file[title="src/main.py"]').waitFor({ state: 'hidden' });
    assert.equal(await dialog.getByRole('tab').count(), 7);
    for (const file of files) {
      await dialog.getByRole('tab', { name: path.posix.basename(file.name), exact: true }).click();
      assert.equal(await dialog.locator('.code-workspace__source code').textContent(), file.content.replace(/\r\n/g, '\n'));
    }
    await dialog.getByRole('tab', { name: 'index.html', exact: true }).click();
    await dialog.getByRole('button', { name: 'HTML 미리보기', exact: true }).click();
    const preview = dialog.frameLocator('iframe');
    await preview.getByRole('heading', { name: '테스트 앱', exact: true }).waitFor();
    assert.equal(await preview.locator('h1').evaluate(node => getComputedStyle(node).color), 'rgb(240, 20, 30)');
    assert.equal(await preview.locator('body').getAttribute('data-executed'), null);
    assert.equal(await preview.locator('script, iframe').count(), 0);
    assert.equal(await dialog.locator('iframe').getAttribute('sandbox'), '');
    await page.screenshot({ path: path.join(evidence, 'html-preview.png') });
    await dialog.getByRole('tab', { name: 'main.py', exact: true }).click();
    await dialog.getByRole('button', { name: '편집', exact: true }).click();
    const editor = dialog.getByRole('textbox', { name: '코드 파일 내용', exact: true });
    const modified = '# 수정된 Python\nprint("완료")\n';
    await editor.fill(modified);
    const downloadEvent = page.waitForEvent('download');
    await editor.press('Control+s');
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), 'main.py');
    const saved = path.join(evidence, 'main.py');
    await download.saveAs(saved);
    assert.equal(fs.readFileSync(saved, 'utf8'), modified);
    await dialog.getByRole('button', { name: '코드 보기', exact: true }).click();
    assert.equal(await dialog.locator('.code-workspace__source code').textContent(), modified);
    await page.screenshot({ path: path.join(evidence, 'python-editor.png') });
    await dialog.getByRole('button', { name: '코드 작업실 닫기', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: '코드 작업실 열기', exact: true }).click();
    await dialog.waitFor();
    assert.equal(await dialog.locator('.code-workspace__source code').textContent(), modified);
    await dialog.getByRole('button', { name: '내 파일 열기', exact: true }).click({ trial: true });
    await dialog.locator('input[type=file]').setInputFiles({ name: 'local.txt', mimeType: 'text/plain', buffer: Buffer.from('로컬 파일 내용') });
    await dialog.getByRole('tab', { name: 'local.txt', exact: true }).waitFor();
    assert.equal(await dialog.locator('.code-workspace__source code').textContent(), '로컬 파일 내용');
    await dialog.getByRole('button', { name: '편집기 접기', exact: true }).click();
    await dialog.locator('.code-workspace__editor-main').waitFor({ state: 'hidden' });
    await dialog.getByRole('button', { name: '편집기 펼치기', exact: true }).click();
    await dialog.locator('.code-workspace__source code').waitFor();
    console.log('Code workspace: seven file formats, tabs/source, UTF-8 local import, editing/Ctrl+S bytes, retained drafts, sandboxed HTML/CSS preview and script isolation passed.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
