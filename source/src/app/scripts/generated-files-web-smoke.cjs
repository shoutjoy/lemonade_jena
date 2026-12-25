const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../../..');
const dist = path.resolve(__dirname, '../dist/renderer');
const evidence = path.join(root, '.test-work/generated-files-web');
fs.mkdirSync(evidence, { recursive: true });
const fixture = { id: 'download-web-test', title: '다운로드 검증', updatedAt: 1000, model: null, messages: [
  { role: 'user', content: '프로그램을 만들어 주세요' },
  { role: 'assistant', content: '```python filename=src/main.py\nprint("안녕")\n```', toolCalls: [
    { name: 'create_download', args: '', result: 'ready', status: 'done', generatedFiles: [{ name: 'README.md', content: '# 사용법\n테스트' }] },
  ] },
] };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const filename = path.resolve(dist, pathname === '/' ? 'index.html' : '.' + pathname);
  if (!filename.startsWith(dist + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) { res.writeHead(404).end(); return; }
  const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }[path.extname(filename)] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': mime }); fs.createReadStream(filename).pipe(res);
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ acceptDownloads: true });
    const url = `http://127.0.0.1:${server.address().port}`;
    await page.goto(url);
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.evaluate(fixture => {
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^다운로드 검증,/ }).click();
    const save = async (label, filename) => {
      const pending = page.waitForEvent('download');
      await page.getByRole('button', { name: label, exact: true }).click();
      const download = await pending;
      await download.saveAs(path.join(evidence, filename));
      assert.equal(await download.failure(), null);
      return download.suggestedFilename();
    };
    assert.equal(await save('README.md 다운로드', 'README.md'), 'README.md');
    assert.equal(fs.readFileSync(path.join(evidence, 'README.md'), 'utf8'), '# 사용법\n테스트');
    assert.equal(await save('src/main.py 다운로드', 'main.py'), 'main.py');
    assert.equal(fs.readFileSync(path.join(evidence, 'main.py'), 'utf8'), 'print("안녕")\n');
    await save('코드·파일 ZIP 다운로드 (2)', 'answer.zip');
    await save('대화·개발 코드 ZIP 다운로드', 'conversation.zip');
    const check = spawnSync('python', ['-c', 'import zipfile,sys,pathlib; p=pathlib.Path(sys.argv[1]); a=zipfile.ZipFile(p/"answer.zip"); c=zipfile.ZipFile(p/"conversation.zip"); assert a.testzip() is None and c.testzip() is None; assert a.namelist()==["src/main.py","README.md"]; assert c.namelist()==["conversation.md","answer-1/src/main.py","answer-1/README.md"]; assert a.read("README.md").decode()=="# 사용법\\n테스트"; assert "프로그램" in c.read("conversation.md").decode()', evidence], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr);
    await page.reload();
    await page.getByRole('button', { name: 'README.md 다운로드', exact: true }).waitFor();
    await page.screenshot({ path: path.join(evidence, 'downloads.png') });
    console.log('Browser UI: actual individual downloads, UTF-8 bytes, answer ZIP, conversation ZIP, CRC, and reload persistence passed.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
