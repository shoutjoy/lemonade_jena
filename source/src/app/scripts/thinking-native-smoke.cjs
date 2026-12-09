const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const appRoot = path.resolve(__dirname, '..');
const root = path.resolve(appRoot, '../../..');
const executable = path.join(appRoot, 'src-tauri/target/release/lemonade-app.exe');
const profile = path.join(root, 'evidence/thinking-test-profile');

(async () => {
  const child = spawn(executable, [], { cwd: path.dirname(executable), windowsHide: true, stdio: 'ignore', env: {
    ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9234 --enable-automation',
  } });
  let browser;
  try {
    for (let i = 0; i < 60; i++) {
      try { browser = await chromium.connectOverCDP('http://127.0.0.1:9234'); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(browser, 'Native test profile did not start');
    const session = await browser.newBrowserCDPSession();
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(args.some(arg => arg.toLowerCase().includes(profile.toLowerCase())), 'Refusing non-test profile');
    const page = browser.contexts()[0].pages()[0];
    await page.waitForURL(/tauri\.localhost/);
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('lemonade:mcp_enabled', 'false');
      localStorage.setItem('lemonade:persist_conversations', 'true');
      localStorage.setItem('lemonade:chat_thinking_mode', 'normal');
    });
    const requests = [];
    page.on('request', request => {
      if (/\/api\/v1\/chat\/completions$/.test(request.url())) {
        const body = request.postDataJSON();
        requests.push(body);
        console.log(JSON.stringify({ think: body.think, template: body.chat_template_kwargs, maxTokens: body.max_tokens }));
      }
    });
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.composer__input')?.getAttribute('placeholder')?.includes('gemma4-it-e4b-FLM'), null, { timeout: 30000 });
    await page.locator('.composer__input').fill('17 곱하기 23은?');
    await page.locator('.composer__send').click();
    await page.locator('.message__thinking-content').first().waitFor({ timeout: 60000 });
    await page.waitForFunction(() => document.querySelector('.message--assistant .message__actions'), null, { timeout: 120000 });
    const first = page.locator('.message--assistant').first();
    const reasoning = await first.locator('.message__thinking-content').textContent();
    assert.ok(reasoning.trim().length > 0, 'real FLM reasoning must be displayed');
    assert.ok((await first.locator('.message__content').last().textContent()).includes('391'));
    assert.equal(requests[0].think, true);
    assert.equal(requests[0].chat_template_kwargs.enable_thinking, true);
    assert.ok(requests[0].max_tokens > 8192);
    await first.locator('.message__thinking').evaluate(element => { element.open = true; });
    await page.screenshot({ path: path.join(root, 'evidence/thinking-native.png'), fullPage: true });
    await page.reload();
    await page.locator('.message--assistant .message__thinking-content').first().waitFor({ state: 'attached' });
    assert.equal(await page.locator('.message--assistant .message__thinking-content').first().textContent(), reasoning);
    await page.locator('.composer__thinking-trigger').click();
    await page.getByRole('menuitemradio').last().click();
    await page.locator('.composer__input').fill('3+3는? 숫자만 답해줘.');
    await page.locator('.composer__send').click();
    await page.waitForFunction(() => document.querySelectorAll('.message--assistant .message__actions').length === 2, null, { timeout: 60000 });
    assert.equal(requests[1].think, false);
    assert.equal(requests[1].chat_template_kwargs.enable_thinking, false);
    assert.equal(await page.locator('.message--assistant').last().locator('.message__thinking').count(), 0);
    const result = { model: requests[0].model, maxTokens: requests[0].max_tokens, reasoningCharacters: reasoning.length,
      persistedReasoning: true, thinkingOffVerified: true };
    fs.writeFileSync(path.join(root, 'evidence/thinking-native-results.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
  } finally {
    if (browser) await browser.close();
    child.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
