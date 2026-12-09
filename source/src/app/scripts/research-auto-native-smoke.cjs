const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const appRoot = path.resolve(__dirname, '..');
const root = path.resolve(appRoot, '../../..');
const executable = process.env.RESEARCH_APP_EXECUTABLE || path.join(appRoot, 'src-tauri/target/release/lemonade-app.exe');
const profile = path.join(root, 'evidence/research-auto-test-profile');
const model = 'Qwen3.8-27B-GGUF';
(async () => {
  const child = spawn(executable, [], { cwd: path.dirname(executable), windowsHide: true, stdio: 'ignore', env: { ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9229 --enable-automation' } });
  let browser;
  try {
    for (let i = 0; i < 40; i++) {
      try { browser = await chromium.connectOverCDP('http://127.0.0.1:9229'); break; } catch { await new Promise(r => setTimeout(r, 500)); }
    }
    assert.ok(browser, 'Native test profile did not start');
    const session = await browser.newBrowserCDPSession();
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(args.some(a => a.toLowerCase().includes(profile.toLowerCase())), 'Refusing non-test profile');
    const page = browser.contexts()[0].pages()[0];
    await page.waitForURL(/tauri\.localhost/);
    await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: {
      status: 'ok', version: 'test', model_loaded: model,
      all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', device: 'vulkan', recipe_options: { ctx_size: 8192 }, input_modalities: ['text'], output_modalities: ['text'] }],
    } }));
    await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [{ id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'], input_modalities: ['text'], output_modalities: ['text'] }] } }));
    await page.route(/\/api\/v1\/models\/[^/]+\/runtime(?:\?.*)?$/, route => route.fulfill({ json: { ctx_size: 8192 } }));
    const requests = [];
    await page.route(/\/api\/v1\/chat\/completions$/, async route => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ contentType: 'text/event-stream', body:
        'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: 'Search-grounded response received.' }, finish_reason: null }] }) + '\n\n'
        + 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n' });
    });
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('lemonade:mcp_enabled', 'false'); });
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.composer__input')?.getAttribute('placeholder')?.includes('Qwen3'));
    await page.getByRole('checkbox', { name: '학술검색 자동 참고', exact: true }).check();
    await page.getByRole('checkbox', { name: '웹검색 자동 참고', exact: true }).check();
    await page.screenshot({ path: path.join(root, 'evidence/research-auto-checkboxes.png') });
    await page.locator('.composer__input').fill('부모코칭 역량에 대해서 개념과 요인을 설명해줘.');
    await page.locator('.composer__send').click();
    await page.waitForFunction(() => document.querySelector('.message--assistant')?.textContent.includes('Search-grounded response received.'), null, { timeout: 60000 });
    assert.equal(requests.length, 1);
    const prompt = JSON.stringify(requests[0].messages);
    assert.ok(prompt.includes('검색 참고자료') && prompt.includes('초록:') && prompt.includes('검색 요약:') && prompt.includes('URL:'));
    assert.ok(prompt.includes('parent coaching competency'));
    assert.ok(prompt.includes('검색 자료와 모델의 일반 지식을 함께 활용'));
    assert.ok(prompt.includes('임의로 출처를 붙이지 마세요'));
    assert.ok(!/원효|교방춤|다자이|Intercultural Korean|Organizational IT/.test(prompt));
    assert.ok(await page.locator('.message--user').first().textContent().then(x => x.includes('검색 참고자료')));
    await page.getByRole('checkbox', { name: '학술검색 자동 참고', exact: true }).uncheck();
    await page.getByRole('checkbox', { name: '웹검색 자동 참고', exact: true }).uncheck();
    await page.locator('.composer__input').fill('plain question without search');
    await page.locator('.composer__send').click();
    for (let i = 0; i < 50 && requests.length < 2; i++) await new Promise(r => setTimeout(r, 100));
    assert.equal(requests.length, 2);
    const followup = requests[1].messages.filter(x => x.role === 'user').at(-1).content;
    assert.ok(followup.startsWith('plain question without search'));
    assert.ok(followup.includes('검색 자료와 모델의 일반 지식을 함께 활용'));
    assert.ok(!followup.includes('[검색 참고자료'));
    await page.getByRole('button', { name: '학술검색', exact: true }).click();
    await page.getByRole('textbox', { name: '검색어', exact: true }).fill('You 부모코칭 역량');
    await page.getByRole('button', { name: '검색', exact: true }).click();
    await page.getByText('실제 검색어: 부모코칭 역량 / parent coaching competency', { exact: true }).waitFor({ timeout: 60000 });
    assert.ok(await page.locator('.research-search__results article').count() > 0);
    assert.ok(!/원효|교방춤|다자이|Intercultural Korean|Organizational IT/.test(await page.locator('.research-search__results').textContent()));
    await page.screenshot({ path: path.join(root, 'evidence/research-relevance-native.png') });
    await page.getByRole('button', { name: '닫기', exact: true }).click();
    await page.getByRole('checkbox', { name: '학술검색 자동 참고', exact: true }).check();
    await page.locator('.composer__input').fill('zzqvplmproofunfindable');
    await page.locator('.composer__send').click();
    for (let i = 0; i < 600 && requests.length < 3; i++) await new Promise(r => setTimeout(r, 100));
    assert.equal(requests.length, 3);
    const fallback = requests[2].messages.filter(x => x.role === 'user').at(-1).content;
    assert.ok(fallback.includes('관련 자료를 확보하지 못했습니다') && fallback.includes('모델의 일반 지식'));
    fs.writeFileSync(path.join(root, 'evidence/research-auto-test-results.json'), JSON.stringify({ checkedSearchIncludedInModelRequest: true, uncheckedSearchSkipped: true, sourceContextStoredInConversation: true, koreanQueryRelevant: true, manualQueryRelevant: true, modelKnowledgeAllowed: true, noResultsFallsBackToModelKnowledge: true, inference: 'mocked; real native searches' }, null, 2));
    console.log('PASS: checked academic/web searches appear in model request and conversation; unchecked send has no added search context. Inference mocked; searches real.');
  } finally { if (browser) await browser.close(); child.kill(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
