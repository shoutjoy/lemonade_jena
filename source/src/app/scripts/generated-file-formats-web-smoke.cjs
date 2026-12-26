const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../../..');
const dist = path.resolve(__dirname, '../dist/renderer');
const evidence = path.join(root, '.test-work/file-formats');
fs.mkdirSync(evidence, { recursive: true });
const blocks = [
  ...Array.from({ length: 5 }, () => ['R', 'library(ggplot2)\nx <- 1']),
  ['python filename=main.py', 'print("한글")'],
  ['javascript filename=app.js', 'const value = 1;'],
  ['html filename=index.html', '<!doctype html><html><body>검증</body></html>'],
  ['markdown filename=README.md', '# 문서'],
  ['docx filename=report.docx', '한글 보고서 < & >\n둘째 줄'],
];
const fixture = { id: 'file-formats', title: '파일 형식 검증', updatedAt: 1000, model: null, messages: [
  { role: 'user', content: 'R, Python, JS, HTML, Markdown, Word 문서를 만들어 주세요.' },
  { role: 'assistant', content: blocks.map(([info, body]) => '```' + info + '\n' + body + '\n```').join('\n\n') },
] };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const filename = path.resolve(dist, pathname === '/' ? 'index.html' : '.' + pathname);
  if (!filename.startsWith(dist + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' }[path.extname(filename)] || 'application/octet-stream' });
  fs.createReadStream(filename).pipe(res);
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ acceptDownloads: true });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.evaluate(fixture => {
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^파일 형식 검증,/ }).click();
    const names = ['file-1.R', 'file-2.R', 'file-3.R', 'file-4.R', 'file-5.R', 'main.py', 'app.js', 'index.html', 'README.md', 'report.docx'];
    for (const name of names) await page.getByRole('button', { name: name + ' 다운로드', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: /file-\d\.txt 다운로드/ }).count(), 0);
    async function save(label, expected) {
      const pending = page.waitForEvent('download');
      await page.getByRole('button', { name: label, exact: true }).click();
      const download = await pending;
      assert.equal(download.suggestedFilename(), expected);
      await download.saveAs(path.join(evidence, expected));
      assert.equal(await download.failure(), null);
    }
    for (const name of names) await save(name + ' 다운로드', name);
    await save('코드·파일 ZIP 다운로드 (10)', 'generated-code.zip');
    const check = spawnSync('python', ['-c', 'import sys,pathlib,zipfile,io; from docx import Document; p=pathlib.Path(sys.argv[1]); z=zipfile.ZipFile(p/"generated-code.zip"); assert z.testzip() is None; assert len(z.namelist())==10; assert all(z.read(n)==(p/n).read_bytes() for n in z.namelist()); assert (p/"file-5.R").read_text(encoding="utf-8")=="library(ggplot2)\\nx <- 1\\n"; assert Document(p/"report.docx").paragraphs[0].text=="한글 보고서 < & >"', evidence], { encoding: 'utf8' });
    assert.equal(check.status, 0, check.stderr);
    await page.screenshot({ path: path.join(evidence, 'downloads.png'), fullPage: true });
    console.log('Browser file formats passed: five R files, Python, JS, HTML, Markdown, real DOCX, individual/ZIP byte equality.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
