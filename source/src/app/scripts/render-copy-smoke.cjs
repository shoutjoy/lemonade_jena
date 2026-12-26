const { chromium, expect } = require('@playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dist = path.resolve(__dirname, '../dist/renderer');
const evidence = path.resolve(__dirname, '../../../../.test-work/render-copy');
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
    const context = await browser.newContext({ viewport: { width: 1600, height: 1100 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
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
    let markdown = '### CFA 요약\n\n**굵은 내용**과 *기울임*입니다.\n\n1. 첫 항목\n2. 둘째 항목\n\n| 구분 | 내용 |\n| --- | --- |\n| 목적 | 모형 검증 |\n\n```python\nif True:\n    print("hello")\n```';
    markdown += '\n\n<span style="display:none">숨긴 내용</span>';
    await page.evaluate(markdown => {
      const fixture = { id: 'render-copy-fixture', title: '서식 복사 검증', updatedAt: Date.now(), model: null, messages: [{ role: 'user', content: '질문은 복사하지 않음' }, { role: 'assistant', content: markdown, thinking: '추론은 복사하지 않음' }] };
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
      localStorage.setItem('lemonade:mcp_enabled', 'false');
    }, markdown);
    await page.reload();
    const answer = page.locator('.message--assistant').last();
    await expect(answer.locator('.message__body > .message__content table')).toBeVisible();
    const mdCopy = answer.getByRole('button', { name: 'MD Copy', exact: true });
    const renderCopy = answer.getByRole('button', { name: 'Render Copy', exact: true });
    await mdCopy.click();
    assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), markdown);
    await renderCopy.click();
    await expect(answer.getByRole('button', { name: 'Copied', exact: true })).toHaveCount(2);
    const copied = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return { types: item.types, html: await (await item.getType('text/html')).text(), text: (await (await item.getType('text/plain')).text()).replace(/\r\n/g, '\n') };
    });
    assert.ok(copied.types.includes('text/html') && copied.types.includes('text/plain'));
    assert.match(copied.html, /<h3[^>]*>CFA 요약/);
    assert.match(copied.html, /<strong/);
    assert.match(copied.html, /<table[^>]*border/);
    assert.match(copied.html, /1px solid/);
    assert.ok(!copied.html.includes('숨긴 내용')); assert.ok(!copied.text.includes('숨긴 내용'));
    assert.ok(!/code-block__header|word-wrap|<button|<script|javascript:/i.test(copied.html));
    assert.ok(!/###|\*\*|```|추론은|질문은|Wrap:/.test(copied.text));
    assert.ok(copied.text.includes('구분\t내용'));
    assert.ok(copied.text.includes('1. 첫 항목'));
    assert.ok(copied.text.includes('if True:\n    print("hello")'));
    const paste = await context.newPage();
    await paste.goto(base);
    await paste.setContent('<div id="rich" contenteditable="true"></div><textarea id="plain"></textarea>');
    await paste.locator('#rich').focus(); await paste.keyboard.press('Control+V');
    await expect(paste.locator('#rich table')).toHaveCount(1);
    await expect.poll(() => paste.evaluate(() => Array.from(document.querySelectorAll('#rich *')).some(node => node.textContent === '굵은 내용' && Number(getComputedStyle(node).fontWeight) >= 600))).toBe(true);
    await paste.locator('#plain').focus(); await paste.keyboard.press('Control+V');
    await expect(paste.locator('#plain')).toHaveValue(copied.text);
    await paste.screenshot({ path: path.join(evidence, 'rich-paste.png') }).catch(() => {});
    await paste.close(); await page.bringToFront();
    await expect(renderCopy).toBeVisible();
    await page.evaluate(() => {
      document.querySelector('.message--assistant .message__body > .message__content h3').textContent = 'Fallback 제목';
      window.originalClipboardWrite = navigator.clipboard.write.bind(navigator.clipboard);
      Object.defineProperty(navigator.clipboard, 'write', { configurable: true, value: async () => { throw new Error('test fallback'); } });
    });
    await renderCopy.click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Fallback 제목');
    const fallbackHtml = await page.evaluate(async () => { const [item] = await navigator.clipboard.read(); return (await item.getType('text/html')).text(); });
    assert.match(fallbackHtml, /Fallback 제목/);
    await page.evaluate(() => { Object.defineProperty(navigator.clipboard, 'write', { configurable: true, value: window.originalClipboardWrite }); });
    await page.evaluate(() => {
      window.nativeCopies = [];
      window.__TAURI_INTERNALS__ = { invoke: async (command, args) => { window.nativeCopies.push({ command, args }); } };
    });
    await expect(renderCopy).toBeVisible(); await renderCopy.click();
    await expect.poll(() => page.evaluate(() => window.nativeCopies.some(c => c.command === 'plugin:clipboard-manager|write_html'))).toBe(true);
    const native = await page.evaluate(() => window.nativeCopies.find(c => c.command === 'plugin:clipboard-manager|write_html').args);
    assert.match(native.html, /<table/); assert.ok(native.altText.includes('구분\t내용')); assert.ok(!native.altText.includes('###'));
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, 'render-copy-ui.png'), fullPage: true });
    console.log('render copy passed: exact Markdown, rich HTML/plain formats, headings, bold, lists, tables, code indentation, toolbar exclusion, real rich/plain paste, rich copy-event fallback, native writeHtml bridge');
  } finally {
    await browser?.close();
    timers.forEach(clearTimeout);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
