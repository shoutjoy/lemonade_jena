const { chromium, expect } = require('@playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dist = path.resolve(__dirname, '../dist/renderer');
const evidence = path.resolve(__dirname, '../../../../.test-work/external-output-ui');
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
    await page.evaluate(() => {
      window.outputCalls = [];
      window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        window.outputCalls.push({ command, args });
        if (command === 'capture_external_output') return { id: 'target', title: '테스트 메모장', x: 120, y: 240 };
        if (command === 'begin_external_output') return 'output-session';
        return null;
      } };
    });
    const panel = page.getByRole('region', { name: '실시간 입력기 설정' });
    const openPanel = async () => { if (!await panel.isVisible()) await page.locator('.composer__document-trigger').click(); };
    await openPanel();
    await page.getByRole('combobox', { name: '답변 입력 대상' }).selectOption('external');
    await page.locator('.composer__document-trigger').click();
    await page.locator('.composer__input').fill('예약 없는 질문');
    await page.locator('.composer__send').click();
    await expect(panel).toContainText('먼저 ① P1');
    await expect(page.locator('.composer__input')).toHaveValue('예약 없는 질문');
    await page.getByRole('button', { name: '① P1 입력 지점 지정 (5초)' }).click();
    await expect(panel).toContainText('대상: 테스트 메모장');
    await page.getByRole('combobox', { name: '외부 답변 전송 방식' }).selectOption('stream');
    if (await panel.isVisible()) await page.locator('.composer__document-trigger').click();
    await page.locator('.composer__input').fill('외부 스트리밍 검증');
    await page.locator('.composer__send').click();
    try { await expect.poll(() => page.evaluate(() => window.outputCalls.filter(c => c.command === 'write_external_output').map(c => c.args.content))).toContain('첫 문장'); } catch (error) { console.log(await page.locator('body').innerText()); console.log(await page.evaluate(() => window.outputCalls)); throw error; }
    await expect.poll(() => page.evaluate(() => window.outputCalls.filter(c => c.command === 'write_external_output').at(-1)?.args.content)).toBe('첫 문장과 다음 문장');
    await expect(page.locator('.composer__stop')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('lemonade:conversations') || '')).toContain('첫 문장과 다음 문장');
    await openPanel();
    await expect(panel).toContainText('사용 완료');
    await page.getByRole('button', { name: '① P1 입력 지점 지정 (5초)' }).click();
    await page.getByRole('combobox', { name: '외부 답변 전송 방식' }).selectOption('complete');
    await page.evaluate(() => { window.outputCalls = []; });
    if (await panel.isVisible()) await page.locator('.composer__document-trigger').click();
    await page.locator('.composer__input').fill('완성 후 전송 검증');
    await page.locator('.composer__send').click();
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => window.outputCalls.filter(c => c.command === 'write_external_output').length), 0);
    await expect.poll(() => page.evaluate(() => window.outputCalls.filter(c => c.command === 'write_external_output').at(-1)?.args.content)).toBe('첫 문장과 다음 문장');
    await expect(page.locator('.composer__stop')).toHaveCount(0);
    await openPanel();
    await page.evaluate(() => { window.outputCalls = []; });
    await expect(page.getByRole('button', { name: '최근 답변을 P1에 보내기' })).toBeDisabled();
    await page.getByRole('button', { name: '① P1 입력 지점 지정 (5초)' }).click();
    await page.getByRole('button', { name: '최근 답변을 P1에 보내기' }).click();
    await expect.poll(() => page.evaluate(() => window.outputCalls.filter(c => c.command === 'write_external_output').at(-1)?.args.content)).toBe('첫 문장과 다음 문장');
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, 'external-output-ui.png'), fullPage: true });
    console.log('external-output browser smoke passed: target, streaming, completed answer, manual send, internal history');
  } finally {
    await browser?.close();
    timers.forEach(clearTimeout);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
