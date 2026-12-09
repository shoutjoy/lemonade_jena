const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const appRoot = path.resolve(__dirname, '..');
const evidence = path.resolve(appRoot, '../../../evidence');

(async () => {
  const root = path.join(appRoot, 'dist/renderer');
  const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const server = http.createServer((request, response) => {
    const filename = path.resolve(root, '.' + new URL(request.url, 'http://localhost').pathname);
    const target = filename.startsWith(root + path.sep) && fs.existsSync(filename) && fs.statSync(filename).isFile()
      ? filename : path.join(root, 'index.html');
    response.setHeader('Content-Type', mime[path.extname(target)] || 'application/octet-stream');
    fs.createReadStream(target).pipe(response);
  }).listen(4183, '127.0.0.1');
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(() => {
      localStorage.setItem('lemonade:mcp_enabled', 'false');
      localStorage.setItem('lemonade:chat_thinking_mode', 'off');
    });
    const model = 'gemma4-it-e4b-FLM';
    await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: {
      status: 'ok', version: 'test', model_loaded: model,
      all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'flm', recipe_options: { ctx_size: 131072 } }],
    } }));
    await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [
      { id: model, name: model, type: 'llm', recipe: 'flm', labels: ['chat'] },
    ] } }));
    const requests = [];
    await page.route(/\/api\/v1\/chat\/completions$/, async route => {
      requests.push(route.request().postDataJSON());
      const content = requests.length === 1 ? '학술체 답변이다.' : '존댓말 답변입니다.';
      await route.fulfill({ contentType: 'text/event-stream', body:
        `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` });
    });
    await page.goto('http://127.0.0.1:4183');
    const select = page.getByLabel('문체 설정', { exact: true });
    await select.waitFor();
    await page.waitForFunction(() => document.querySelector('.composer__input')?.getAttribute('placeholder')?.includes('gemma4-it-e4b-FLM'));
    assert.equal(await select.inputValue(), 'academic');
    await select.selectOption('academic');
    await page.locator('.composer__input').fill('회귀분석의 개념을 설명해줘.');
    await page.locator('.composer__send').click();
    await page.getByText('학술체 답변이다.', { exact: true }).first().waitFor();
    assert.equal(requests[0].messages[0].role, 'system');
    assert.match(requests[0].messages[0].content, /학술적인 평서체/);
    assert.equal(requests[0].messages.filter(message => message.role === 'system').length, 1);
    assert.equal(await page.locator('.message--user').first().textContent().then(text => text.includes('[답변 문체]')), false);
    await select.selectOption('polite');
    await page.locator('.composer__input').fill('상관분석의 개념을 설명해줘.');
    await page.locator('.composer__send').click();
    await page.getByText('존댓말 답변입니다.', { exact: true }).first().waitFor();
    assert.match(requests[1].messages[0].content, /정중한 존댓말/);
    assert.doesNotMatch(requests[1].messages[0].content, /학술적인 평서체/);
    await select.selectOption('academic');
    await page.reload();
    await select.waitFor();
    assert.equal(await select.inputValue(), 'academic');
    const layout = await page.evaluate(() => {
      const input = document.querySelector('.composer__bar').getBoundingClientRect();
      const control = document.querySelector('.composer__writing-style').getBoundingClientRect();
      const web = document.querySelectorAll('.research-search__toggle')[1].getBoundingClientRect();
      return { inputBottom: input.bottom, styleTop: control.top, styleBottom: control.bottom, styleLeft: control.left, webTop: web.top, webBottom: web.bottom, webRight: web.right };
    });
    assert.ok(layout.styleTop >= layout.inputBottom);
    assert.ok(layout.styleLeft >= layout.webRight);
    assert.ok(layout.styleTop < layout.webBottom && layout.styleBottom > layout.webTop);
    await page.screenshot({ path: path.join(evidence, 'writing-style-1440.png') });
    await page.setViewportSize({ width: 720, height: 1000 });
    await page.screenshot({ path: path.join(evidence, 'writing-style-720.png') });
    fs.writeFileSync(path.join(evidence, 'writing-style-results.json'), JSON.stringify({
      default: 'academic', academicRequestVerified: true, politeRequestVerified: true, persistedAfterReload: true, layout,
    }, null, 2));
    console.log('Writing style: polite/academic requests, switching, persistence, unchanged user text and placement passed.');
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
