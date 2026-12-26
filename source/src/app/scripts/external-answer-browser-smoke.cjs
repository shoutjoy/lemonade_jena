const { chromium, expect } = require('@playwright/test');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const dist = path.resolve(__dirname, '../dist/renderer');
const evidence = path.resolve(__dirname, '../../../../.test-work/external-answer-ui');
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
      const fixture = { id: 'external-answer-fixture', title: '개별 답변 외부 전송', updatedAt: Date.now(), model: null, messages: [{ role: 'user', content: '첫 질문' }, { role: 'assistant', content: '이전 답변: 한글 문서에 넣을 내용입니다.' }, { role: 'user', content: '다음 질문' }, { role: 'assistant', content: '최근 답변: 다른 내용입니다.' }] };
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
      localStorage.setItem('lemonade:mcp_enabled', 'false');
      localStorage.setItem('lemonade:chat_thinking_mode', 'off');
    });
    await page.reload();
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      window.outputCalls = [];
      window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
        window.outputCalls.push({ command, args });
        if (command === 'write_external_output' && window.failExternalWrite) throw new Error('입력 창이 변경되어 전송을 중단했습니다.');
        if (command === 'capture_external_output') return { id: 'target', title: '테스트 메모장', x: 120, y: 240 };
        if (command === 'begin_external_output') return 'output-session';
        return null;
      } };
    });
    const actions = page.getByRole('button', { name: '외부 문서에 넣기', exact: true });
    await expect(actions).toHaveCount(2);
    const dialog = page.getByRole('dialog', { name: '이 답변을 외부 문서에 넣기' });
    const reserve = () => dialog.getByRole('button', { name: '① 외부 문서 입력 지점 지정 (5초)' }).click();
    const send = dialog.getByRole('button', { name: '② 이 답변을 외부 문서에 보내기' });
    await actions.first().click();
    await expect(dialog.getByLabel('전송할 답변 미리보기')).toHaveText('이전 답변: 한글 문서에 넣을 내용입니다.');
    await expect(send).toBeDisabled();
    await reserve();
    await expect(dialog).toContainText('P1 준비 · 테스트 메모장');
    await send.click();
    await expect(dialog.getByRole('status')).toContainText('선택한 답변을 외부 문서에 넣었습니다.');
    assert.equal(await page.evaluate(() => window.outputCalls.filter(c => c.command === 'write_external_output').at(-1).args.content), '이전 답변: 한글 문서에 넣을 내용입니다.');
    assert.equal(await page.getByRole('region', { name: '코드 작업실', exact: true }).count(), 0);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('lemonade:conversations'))).toContain('이전 답변: 한글 문서에 넣을 내용입니다.');
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    await expect(actions.first()).toBeFocused();
    await actions.last().click();
    await expect(send).toBeDisabled();
    await reserve();
    await page.evaluate(() => { window.failExternalWrite = true; });
    await send.click();
    await expect(dialog.getByRole('status')).toContainText('입력 창이 변경되어');
    await expect(dialog.getByLabel('전송할 답변 미리보기')).toHaveText('최근 답변: 다른 내용입니다.');
    await expect(send).toBeDisabled();
    await page.evaluate(() => { window.failExternalWrite = false; });
    await reserve(); await send.click();
    await expect(dialog.getByRole('status')).toContainText('선택한 답변을 외부 문서에 넣었습니다.');
    assert.equal(await page.evaluate(() => window.outputCalls.filter(c => c.command === 'write_external_output').at(-1).args.content), '최근 답변: 다른 내용입니다.');
    await dialog.getByRole('button', { name: '닫기', exact: true }).click();
    const internal = page.getByRole('button', { name: '← 커서 위치', exact: true }).first();
    await internal.click();
    await expect(internal.locator('..')).toContainText('외부 한글·Word·메모장에는');
    await actions.first().click();
    const beforeCancel = await page.evaluate(() => window.outputCalls.filter(c => c.command === 'write_external_output').length);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    assert.equal(await page.evaluate(() => window.outputCalls.filter(c => c.command === 'write_external_output').length), beforeCancel);
    await actions.first().click();
    fs.mkdirSync(evidence, { recursive: true });
    await page.screenshot({ path: path.join(evidence, 'external-answer-ui.png'), fullPage: true });
    console.log('per-answer external output passed: selected older answer, preview, native bridge payload, internal history, failure/reselect/retry, clear internal labels, keyboard close');
  } finally {
    await browser?.close();
    timers.forEach(clearTimeout);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
