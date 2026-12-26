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
    await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__copiedPath = text; } } }); });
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
    const resizer = page.getByRole('separator', { name: '작업실 너비 조절', exact: true });
    const initialWidth = (await dialog.boundingBox()).width;
    const grip = await resizer.boundingBox();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x - 120, grip.y + grip.height / 2, { steps: 12 });
    await page.mouse.up();
    assert.ok((await dialog.boundingBox()).width < initialWidth - 90);
    assert.equal(await resizer.evaluate(element => element.classList.contains('is-resizing')), false);
    await resizer.focus();
    await resizer.press('End');
    assert.equal(await resizer.getAttribute('aria-valuenow'), '75');
    await resizer.press('ArrowRight');
    assert.equal(await resizer.getAttribute('aria-valuenow'), '75');
    await resizer.press('Home');
    assert.equal(await resizer.getAttribute('aria-valuenow'), '40');
    await resizer.press('ArrowLeft');
    assert.equal(await resizer.getAttribute('aria-valuenow'), '40');
    await resizer.dblclick();
    assert.equal(await resizer.getAttribute('aria-valuenow'), '60');
    await page.screenshot({ path: path.join(evidence, 'resize-handle.png') });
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
    await dialog.getByRole('tab', { name: 'main.py', exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: '상대 경로 복사', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__copiedPath), 'src/main.py');
    await page.getByRole('menu').waitFor({ state: 'hidden' });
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
    await page.getByRole('button', { name: 'Explorer', exact: true }).click();
    await dialog.waitFor();
    assert.equal(await dialog.locator('.code-workspace__source code').textContent(), modified);
    await dialog.getByRole('button', { name: '내 파일 열기', exact: true }).click({ trial: true });
    await dialog.locator('input[type=file]').setInputFiles({ name: 'local.txt', mimeType: 'text/plain', buffer: Buffer.from('로컬 파일 내용') });
    await dialog.getByRole('tab', { name: 'local.txt', exact: true }).waitFor();
    assert.equal(await dialog.locator('.code-workspace__source code').textContent(), '로컬 파일 내용');
    await dialog.getByRole('button', { name: '편집기 접기', exact: true }).click();
    await resizer.waitFor({ state: 'hidden' });
    await dialog.locator('.code-workspace__editor-main').waitFor({ state: 'hidden' });
    await dialog.getByRole('button', { name: '편집기 펼치기', exact: true }).click();
    await dialog.locator('.code-workspace__source code').waitFor();
    await page.evaluate(() => {
      const files = { '.hidden.txt': 'hidden', 'node_modules/dependency.txt': 'dep', 'image.bin': '\u0000binary' };
      for (let index=0; index<1105; index++) files[`many/item-${String(index).padStart(4,'0')}.txt`] = '';
      window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        if (command === 'plugin:clipboard-manager|write_text') { if (window.__failClipboard) throw new Error('clipboard denied'); window.__copiedPath = args.text; return; }
        if (command === 'select_project') return { id: 'directory-ui', path: 'C:\\directory-ui' };
        if (command === 'list_project_files') return { files: Object.keys(files), directories: [], truncated: false };
        if (command === 'read_project_file') return files[args.name];
        if (command === 'list_project_directory') {
          const prefix = args.name ? args.name + '/' : '';
          const entries = new Map();
          for (const path of Object.keys(files)) {
            if (!path.startsWith(prefix)) continue;
            const relative = path.slice(prefix.length);
            const name = relative.split('/')[0];
            entries.set(name, { name, path: prefix + name, kind: relative.includes('/') ? 'directory' : 'file' });
          }
          const sorted = [...entries.values()].sort((a,b) => a.name.localeCompare(b.name));
          const result = sorted.slice(args.offset, args.offset + 200);
          const next = args.offset + result.length;
          return { entries: result, total: sorted.length, nextOffset: next < sorted.length ? next : null };
        }
        return [];
      } };
    });
    await dialog.getByRole('button', { name: '편집', exact: true }).click();
    await dialog.getByRole('button', { name: 'Chat 파일 폴더 열기', exact: true }).click();
    await dialog.locator('.code-workspace__file[title=".hidden.txt"]').waitFor();
    await dialog.locator('.code-workspace__file[title="image.bin"]').waitFor();
    const hiddenFile = dialog.locator('.code-workspace__file[title=".hidden.txt"]');
    await hiddenFile.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '파일 위치 경로 복사', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__copiedPath), 'C:\\directory-ui\\.hidden.txt');
    await hiddenFile.click({ button: 'right' });
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'hidden' });
    await hiddenFile.click({ button: 'right' });
    await dialog.getByRole('button', { name: '코드 보기', exact: true }).click();
    await page.getByRole('menu').waitFor({ state: 'hidden' });
    await dialog.locator('summary[title="node_modules"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '파일 위치 경로 복사', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__copiedPath), 'C:\\directory-ui\\node_modules');
    await dialog.locator('summary[title="node_modules"]').click();
    await dialog.locator('.code-workspace__file[title="node_modules/dependency.txt"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '파일 위치 경로 복사', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__copiedPath), 'C:\\directory-ui\\node_modules\\dependency.txt');
    await dialog.locator('header small').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '파일 위치 경로 복사', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__copiedPath), 'C:\\directory-ui');
    await dialog.locator('.code-workspace__file[title="node_modules/dependency.txt"]').waitFor();
    await page.evaluate(() => { window.__failClipboard = true; });
    await hiddenFile.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '파일 위치 경로 복사', exact: true }).click();
    await require('@playwright/test').expect(dialog.locator('.code-workspace__status')).toContainText('경로 복사 실패');
    await page.evaluate(() => { window.__failClipboard = false; });
    await dialog.locator('summary[title="many"]').click();
    const many = dialog.locator('[data-directory="many"]');
    await require('@playwright/test').expect(many.locator('.code-workspace__file')).toHaveCount(200);
    while (await many.getByRole('button', { name: /^더 보기/ }).count()) {
      const count = await many.locator('.code-workspace__file').count();
      await many.getByRole('button', { name: /^더 보기/ }).click();
      await require('@playwright/test').expect.poll(() => many.locator('.code-workspace__file').count()).toBeGreaterThan(count);
    }
    assert.equal(await many.locator('.code-workspace__file').count(), 1105);
    await page.screenshot({ path: path.join(evidence, 'all-directory-entries.png') });
    console.log('Code workspace: seven file formats, tabs/source, UTF-8 local import, editing/Ctrl+S bytes, retained drafts, sandboxed HTML/CSS preview and script isolation passed.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
