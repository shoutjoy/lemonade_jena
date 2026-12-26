const { chromium, expect } = require('@playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const native = process.env.LEMONADE_WRAP_NATIVE === '1';
const dist = path.resolve(__dirname, '../dist/renderer');
const evidence = path.resolve(__dirname, '../../../../.test-work/word-wrap');
const content = '# 긴 문서\n' + '자동 줄바꿈을 확인하는 문장입니다. '.repeat(35) + '\n' + 'x'.repeat(500) + '\n\t들여쓰기\n끝';
const fixture = { id: 'wrap-test', title: 'Wrap 검증', updatedAt: 1000, model: null, messages: [
  { role: 'user', content: '문서를 보여 주세요' },
  { role: 'assistant', content: '```text\n' + content + '\n```', toolCalls: [{ name: 'create_download', args: '', result: 'ready', status: 'done', generatedFiles: [{ name: 'wrap.md', content }] }] },
] };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const filename = path.resolve(dist, pathname === '/' ? 'index.html' : '.' + pathname);
  if (!filename.startsWith(dist + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' })[path.extname(filename)] || 'application/octet-stream' });
  fs.createReadStream(filename).pipe(res);
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser, child;
  try {
    let page;
    if (native) {
      fs.mkdirSync(evidence, { recursive: true });
      const profile = path.join(evidence, `profile-${Date.now()}-${process.pid}`);
      const port = 9246;
      child = spawn(path.resolve(__dirname, '../../../../payload/app/lemonade-app.exe'), [], { windowsHide: true, stdio: 'ignore', env: {
        ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --enable-automation`,
      } });
      for (let attempt = 0; attempt < 60; attempt++) {
        try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
        catch { await new Promise(resolve => setTimeout(resolve, 500)); }
      }
      assert.ok(browser, 'Native test WebView2 did not start');
      page = browser.contexts()[0].pages()[0];
      await page.waitForURL(/tauri\.localhost/);
    } else {
      browser = await chromium.launch({ channel: 'chrome', headless: true });
      page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      await page.goto(`http://127.0.0.1:${server.address().port}`);
    }
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.evaluate(fixture => {
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^Wrap 검증,/ }).click();
    const block = page.locator('.message--assistant .code-block').first();
    await expect(block.locator('.word-wrap-button')).toHaveAttribute('aria-pressed', 'true');
    await block.locator('.word-wrap-button').click();
    await expect(block).not.toHaveClass(/is-wrapped/);
    const generated = page.locator('.generated-files__preview .word-wrap-view').first();
    await expect(generated.locator('.word-wrap-button')).toHaveAttribute('aria-pressed', 'false');
    await expect(generated.locator('pre')).toHaveCSS('white-space', 'pre');
    await page.evaluate(content => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { target: 'chat', files: [{ name: 'wrap.md', content }] } })), content);
    const workspace = page.locator('#code-workspace-panel-chat');
    const wrap = workspace.getByRole('button', { name: '자동 줄바꿈 (Wrap)', exact: true });
    await expect(wrap).toHaveAttribute('aria-pressed', 'false');
    await wrap.click();
    const source = workspace.locator('.code-workspace__source');
    await expect.poll(() => source.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
    const secondHeight = await workspace.locator('.code-workspace__numbers > span').nth(1).evaluate(node => node.getBoundingClientRect().height);
    assert.ok(secondHeight > 40, 'The long logical line needs multiple visual lines');
    await workspace.getByRole('button', { name: '편집', exact: true }).click();
    const editor = workspace.getByRole('textbox', { name: '코드 파일 내용' });
    await expect(editor).toHaveValue(content);
    await expect(editor).toHaveAttribute('wrap', 'soft');
    await expect.poll(() => editor.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
    const checkAlignment = async () => {
      const metrics = await workspace.evaluate(node => ({
        mirror: [...node.querySelectorAll('.code-workspace__wrap-measure > div')].map(n => n.getBoundingClientRect().height),
        gutter: [...node.querySelectorAll('.code-workspace__numbers > span')].map(n => n.getBoundingClientRect().height),
        highlightHeight: node.querySelector('.code-workspace__highlight code').getBoundingClientRect().height,
        scrollHeight: node.querySelector('textarea').scrollHeight,
      }));
      assert.deepEqual(metrics.gutter, metrics.mirror);
      assert.ok(Math.abs(metrics.mirror.reduce((a, b) => a + b, 0) - metrics.highlightHeight) < 2, JSON.stringify(metrics));
    };
    await checkAlignment();
    await workspace.getByRole('button', { name: '문서 확대', exact: true }).click();
    await checkAlignment();
    await page.setViewportSize({ width: 1100, height: 900 });
    await expect.poll(() => editor.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
    await checkAlignment();
    await workspace.getByRole('button', { name: '찾기 (Ctrl+F)', exact: true }).click();
    await workspace.getByRole('textbox', { name: '찾을 내용' }).fill('끝');
    await workspace.getByRole('button', { name: '다음 결과', exact: true }).click();
    await expect.poll(() => editor.evaluate(node => node.scrollTop)).toBeGreaterThan(300);
    await expect.poll(() => workspace.locator('.code-workspace__numbers').evaluate(node => node.scrollTop)).toBe(await editor.evaluate(node => node.scrollTop));
    await workspace.getByRole('button', { name: '찾기 닫기', exact: true }).click();
    await wrap.click();
    await expect(editor).toHaveAttribute('wrap', 'off');
    await expect.poll(() => editor.evaluate(node => node.scrollWidth - node.clientWidth)).toBeGreaterThan(100);
    await expect(editor).toHaveValue(content);
    await wrap.click();
    await editor.fill(content + '\n추가');
    await wrap.click();
    await expect(editor).toHaveValue(content + '\n추가');
    await workspace.getByRole('button', { name: '실행 취소 (Ctrl+Z)', exact: true }).click();
    await expect(editor).toHaveValue(content);
    await wrap.click();
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, 'wrapped-editor.png') });
    await page.reload();
    await expect(page.locator('.message--assistant .code-block').first().locator('.word-wrap-button')).toHaveAttribute('aria-pressed', 'true');
    console.log('PASS: wrapping, unbroken strings, shared preference, persistence, line numbers, zoom, resize, content preservation and undo');
  } finally { await browser?.close(); child?.kill(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
