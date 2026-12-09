const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const appRoot = path.resolve(__dirname, '..');
const root = path.resolve(appRoot, '../../..');
const profile = path.join(root, 'evidence/duckduckgo-test-profile');
(async () => {
  const testExecutable = path.join(root, 'evidence/duckduckgo-test-app.exe');
  fs.copyFileSync(path.join(appRoot, 'src-tauri/target/release/lemonade-app.exe'), testExecutable);
  const child = spawn(testExecutable, [], { windowsHide: true, stdio: 'ignore', env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9231 --enable-automation' } });
  let browser;
  try {
    for (let i = 0; i < 40; i++) { try { browser = await chromium.connectOverCDP('http://127.0.0.1:9231'); break; } catch { await new Promise(r => setTimeout(r, 500)); } }
    assert.ok(browser);
    const session = await browser.newBrowserCDPSession();
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(args.some(a => a.toLowerCase().includes(profile.toLowerCase())));
    const page = browser.contexts()[0].pages()[0];
    await page.waitForURL(/tauri\.localhost/);
    const model = 'Qwen3.8-27B-GGUF';
    await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: { status: 'ok', version: 'test', model_loaded: model, all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', device: 'vulkan', recipe_options: { ctx_size: 8192 }, input_modalities: ['text'], output_modalities: ['text'] }] } }));
    await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [{ id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'], input_modalities: ['text'], output_modalities: ['text'] }] } }));
    await page.route(/\/api\/v1\/models\/[^/]+\/runtime(?:\?.*)?$/, route => route.fulfill({ json: { ctx_size: 8192 } }));
    const requests = [];
    await page.route(/\/api\/v1\/chat\/completions$/, async route => { requests.push(route.request().postDataJSON()); await route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: 'Search test passed.' }, finish_reason: null }] }) + '\n\ndata: [DONE]\n\n' }); });
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('lemonade:mcp_enabled', 'false'); });
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.composer__input')?.getAttribute('placeholder')?.includes('Qwen3'));
    await page.screenshot({ path: path.join(root, 'evidence/duckduckgo-startup.png') });
    if (process.env.DUCKDUCKGO_FIXTURE) await page.evaluate(body => {
      const original = window.fetch.bind(window);
      window.fetch = (url, options) => String(url).includes('ipc.localhost/search_research')
        ? Promise.resolve(new Response(JSON.parse(options.body).provider === 'duckduckgo' ? JSON.stringify(body) : '"Wrong provider"', { headers: { 'Tauri-Response': JSON.parse(options.body).provider === 'duckduckgo' ? 'ok' : 'error', 'Content-Type': 'application/json' } }))
        : original(url, options);
    }, fs.readFileSync(path.join(appRoot, 'tests/fixtures/duckduckgo.html'), 'utf8'));
    await page.getByRole('combobox', { name: '웹 검색엔진' }).selectOption('duckduckgo');
    await page.getByRole('button', { name: '웹검색', exact: true }).click();
    await page.getByRole('textbox', { name: '검색어', exact: true }).fill('parent coaching competency');
    await page.getByRole('button', { name: '검색', exact: true }).click();
    await page.getByText('실제 검색어: parent coaching competency', { exact: true }).waitFor({ timeout: 40000 });
    const count = await page.locator('.research-search__results article').count();
    assert.ok(count > 0, await page.locator('.research-search__panel').textContent());
    assert.ok((await page.locator('.research-search__results').textContent()).includes('DuckDuckGo'));
    await page.screenshot({ path: path.join(root, process.env.DUCKDUCKGO_FIXTURE ? 'evidence/duckduckgo-fixture.png' : 'evidence/duckduckgo-native.png') });
    await page.locator('.research-search__results input[type=checkbox]').first().check();
    await page.getByRole('button', { name: '선택한 1개를 질문에 첨부' }).click();
    assert.ok((await page.locator('.composer__input').inputValue()).includes('출처: DuckDuckGo'));
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.fetch = (url, options) => String(url).includes('ipc.localhost/search_research')
        ? Promise.resolve(new Response(JSON.stringify('<div class="result"><a class="result__a" href="https://example.com/coaching">Parent coaching competency</a><a class="result__snippet">Parent coaching summary</a></div>'), { headers: { 'Tauri-Response': JSON.parse(options.body).provider === 'duckduckgo' ? 'ok' : 'error', 'Content-Type': 'application/json' } }))
        : original(url, options);
    });
    await page.getByRole('checkbox', { name: '웹검색 자동 참고', exact: true }).check();
    await page.locator('.composer__input').fill('parent coaching competency');
    await page.locator('.composer__send').click();
    await page.waitForFunction(() => document.querySelector('.message--assistant')?.textContent.includes('Search test passed.'), null, { timeout: 60000 });
    assert.equal(requests.length, 1);
    assert.ok(JSON.stringify(requests[0].messages).includes('출처: DuckDuckGo'), JSON.stringify(requests[0]));
    fs.writeFileSync(path.join(root, 'evidence/duckduckgo-test-results.json'), JSON.stringify({ manualResults: count, manualAttachment: true, automaticContext: true, inference: 'mocked', manualSearch: process.env.DUCKDUCKGO_FIXTURE ? 'recorded DuckDuckGo fixture via IPC' : 'real native DuckDuckGo request', automaticSearch: 'fixture via native IPC; provider checked' }, null, 2));
    console.log('PASS: native DuckDuckGo manual attachment and automatic provider routing/context. Manual search: ' + (process.env.DUCKDUCKGO_FIXTURE ? 'recorded response' : 'live') + '; automatic: fixture.');
  } finally { if (browser) await browser.close(); child.kill(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
