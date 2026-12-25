const { chromium, expect } = require('@playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dist = path.resolve(__dirname, '../dist/renderer');
const evidence = path.resolve(__dirname, '../../../../.test-work/document-stream');
const model = 'document-stream-test';
const timers = new Set();
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/stream') {
    req.resume();
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const send = (content, finish = null) => res.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: finish }] }) + '\n\n');
    send('첫 문장');
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!res.destroyed) { send('과 다음 문장', 'stop'); res.end('data: [DONE]\n\n'); }
    }, 1800);
    timers.add(timer);
    return;
  }
  const filename = path.resolve(dist, pathname === '/' ? 'index.html' : '.' + pathname);
  if (!filename.startsWith(dist + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css' })[path.extname(filename)] || 'application/octet-stream' });
  fs.createReadStream(filename).pipe(res);
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1100 } });
    page.on('pageerror', error => console.error('Page error:', error.message));
    await page.route('https://raw.githubusercontent.com/lemonade-sdk/marketplace/main/apps.json', route => route.fulfill({ json: { apps: [] } }));
    await page.route(/\/api\/v1\/downloads(?:\?.*)?$/, route => route.fulfill({ json: [] }));
    await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: { status: 'ok', version: 'test', model_loaded: model, all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', input_modalities: ['text'], output_modalities: ['text'], recipe_options: { ctx_size: 8192 } }] } }));
    await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [{ id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'], input_modalities: ['text'], output_modalities: ['text'] }] } }));
    await page.route(/\/api\/v1\/models\/[^/]+\/runtime(?:\?.*)?$/, route => route.fulfill({ json: { ctx_size: 8192 } }));
    await page.route(/\/api\/v1\/chat\/completions$/, route => route.continue({ url: base + '/stream' }));
    await page.route(/\/api\/v1\/system-info(?:\?.*)?$/, route => route.fulfill({ json: {} }));
    await page.route(/\/internal\/config(?:\?.*)?$/, route => route.fulfill({ json: {} }));
    await page.goto(base);
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.evaluate(() => {
      localStorage.setItem('lemonade:mcp_enabled', 'false');
      localStorage.setItem('lemonade:chat_thinking_mode', 'off');
    });
    await page.reload();
    await page.waitForTimeout(1000);
    await page.getByRole('button', { name: '새 문서', exact: true }).click();
    const workspace = page.getByRole('region', { name: '코드 작업실', exact: true });
    const editor = workspace.getByRole('textbox', { name: '코드 파일 내용', exact: true });
    await editor.fill('앞뒤');
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(1, 1); });
    const toggle = page.getByRole('button', { name: '문서 실시간 입력 켜기', exact: true });
    await toggle.click();
    await expect(page.locator('.composer__document-toggle')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('.composer__input').fill('문서에 두 문장을 작성해 주세요.');
    await page.locator('.composer__send').click();
    try { await expect(editor).toHaveValue('앞첫 문장뒤'); }
    catch (error) { console.error((await page.locator('body').innerText()).slice(-5000)); throw error; }
    await expect(editor).toBeDisabled();
    await page.locator('.rail__new').evaluate(node => node.click());
    await expect(editor).toHaveValue('앞첫 문장과 다음 문장뒤');
    await expect(editor).toBeEnabled();
    await page.getByRole('combobox', { name: '문서 실시간 입력 위치', exact: true }).selectOption('append');
    await page.locator('.composer__input').fill('한 문장을 더 작성해 주세요.');
    await page.locator('.composer__send').click();
    await expect(editor).toHaveValue('앞첫 문장과 다음 문장뒤첫 문장');
    await page.locator('.composer__stop').click();
    await expect(editor).toBeEnabled();
    assert.equal(await editor.inputValue(), '앞첫 문장과 다음 문장뒤첫 문장');
    await page.waitForTimeout(2000);
    assert.equal(await editor.inputValue(), '앞첫 문장과 다음 문장뒤첫 문장', 'late tokens after Stop must not edit the document');
    await page.locator('.composer__document-toggle').click();
    await expect(page.locator('.composer__document-toggle')).toHaveAttribute('aria-pressed', 'false');
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, 'document-stream.png'), fullPage: true });
    console.log('document-stream browser smoke passed: incremental SSE, cursor, background conversation, append, stop, toggle');
  } finally {
    await browser?.close();
    timers.forEach(clearTimeout);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
