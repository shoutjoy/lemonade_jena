const { chromium, expect } = require('../../node_modules/@playwright/test');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../../..');
const evidence = path.join(root, '.test-work/bridge/native-ui'); fs.mkdirSync(evidence, { recursive: true });
const model = 'document-bridge-fixture';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  let child, browser;
  try {
    const port = await new Promise(resolve => { const server = require('node:net').createServer(); server.listen(0, '127.0.0.1', () => { const number = server.address().port; server.close(() => resolve(number)); }); });
    child = spawn(process.env.LEMONADE_BRIDGE_APP || path.join(root, 'payload/app/lemonade-app.exe'), [], { stdio: 'ignore', windowsHide: true, env: { ...process.env, LEMONADE_BRIDGE_TEST_INSTANCE: 'native-ui', WEBVIEW2_USER_DATA_FOLDER: path.join(evidence, `profile-${Date.now()}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --enable-automation` } });
    for (let i = 0; i < 60; i++) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } catch { await sleep(500); } }
    assert(browser, 'Close the existing Lemonade app before running this isolated native test');
    const page = browser.contexts()[0].pages()[0]; page.setDefaultTimeout(20000);
    await page.waitForURL(/tauri\.localhost/);
    await page.route(/\/api\/v1\/health(?:\?.*)?$/, r => r.fulfill({ json: { status: 'ok', version: 'test', model_loaded: model, all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', input_modalities: ['text'], output_modalities: ['text'], recipe_options: { ctx_size: 8192 } }] } }));
    await page.route(/\/api\/v1\/models(?:\?.*)?$/, r => r.fulfill({ json: { data: [{ id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'], input_modalities: ['text'], output_modalities: ['text'] }] } }));
    await page.route(/\/api\/v1\/models\/[^/]+\/runtime(?:\?.*)?$/, r => r.fulfill({ json: { ctx_size: 8192 } }));
    await page.route(/\/api\/v1\/(system-info|downloads)(?:\?.*)?$/, r => r.fulfill({ json: {} }));
    await page.addInitScript(() => {
      // Protect the user's native cloud settings; this profile uses only a local model fixture.
      const install = () => {
        if (!window.__TAURI_INTERNALS__?.invoke) return false;
        const invoke = window.__TAURI_INTERNALS__.invoke.bind(window.__TAURI_INTERNALS__);
        window.__TAURI_INTERNALS__.invoke = (command, args, ...extra) => command === 'load_cloud_ai_settings' ? Promise.resolve({ path: 'isolated-test', data: null }) : command === 'save_cloud_ai_settings' ? Promise.resolve() : invoke(command, args, ...extra);
        window.bridgeTestHook = true; return true;
      };
      if (!install()) { const timer = setInterval(() => { if (install()) clearInterval(timer); }, 0); }
      const fetch = window.fetch.bind(window);
      window.fetch = (url, options) => {
        if (!String(url).includes('/api/v1/chat/completions')) return fetch(url, options);
        window.fixtureFinished = false;
        return Promise.resolve(new Response(new ReadableStream({ start(controller) {
          const encoder = new TextEncoder();
          const send = (content, finish_reason = null) => controller.enqueue(encoder.encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason }] }) + '\n\n'));
          const chunks = window.fixtureChunks || ['실시간 ', '브릿지 ', '완료'];
          send(chunks[0]); setTimeout(() => send(chunks[1]), 1000); setTimeout(() => { send(chunks[2], 'stop'); controller.enqueue(encoder.encode('data: [DONE]\n\n')); controller.close(); window.fixtureFinished = true; }, 2200);
        } }), { headers: { 'Content-Type': 'text/event-stream' } }));
      };
    });
    await page.reload(); await page.waitForFunction(() => window.bridgeTestHook);
    const output = path.join(evidence, `output-${Date.now()}.txt`); fs.writeFileSync(output, '기존\n');
    const request = request => page.evaluate(request => window.__TAURI_INTERNALS__.invoke('document_bridge_request', { request }), request);
    const result = await request({ action: 'bind', kind: 'txt', path: output }); assert(result.ok, JSON.stringify(result));
    await page.evaluate(binding => {
      const fixture = { id: 'bridge-native-fixture', title: '문서 브릿지 검증', updatedAt: Date.now(), model: null, messages: [{ role: 'user', content: '첫 질문' }, { role: 'assistant', content: '**이전 답변**: 한글😀' }, { role: 'user', content: '둘째 질문' }, { role: 'assistant', content: '최근 답변: 다른 내용' }] };
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] })); localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true'); localStorage.setItem('lemonade:mcp_enabled', 'false'); localStorage.setItem('lemonade:document_bridge_binding', JSON.stringify(binding));
      localStorage.setItem('jena_cloud_ai_settings_v1', JSON.stringify({ profiles: [], roles: { chat: 'local', plan: 'local', agent: 'local' } }));
    }, result.result);
    await page.reload();
    const actions = page.getByRole('button', { name: '외부 문서에 넣기', exact: true }); await expect(actions).toHaveCount(2, { timeout: 20000 });
    await actions.first().click(); const dialog = page.getByRole('dialog', { name: '이 답변을 외부 문서에 넣기' }); await expect(dialog).toBeVisible();
    // Both themes must keep text legible inside native form controls and the Wrap button.
    for (const theme of ['light', 'dark']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme);
      const controls = await dialog.locator('select, .word-wrap-button').evaluateAll(elements => elements.map(element => {
        const style = getComputedStyle(element);
        const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
        const luminance = value => { const c = rgb(value); return c[0] * .2126 + c[1] * .7152 + c[2] * .0722; };
        const a = luminance(style.color), b = luminance(style.backgroundColor);
        return { tag: element.tagName, color: style.color, background: style.backgroundColor, contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
      }));
      for (const control of controls) assert(control.contrast >= 4.5, `${theme}: ${JSON.stringify(control)}`);
      await page.screenshot({ path: path.join(evidence, `bridge-dialog-${theme}.png`), fullPage: true });
    }
    await dialog.getByRole('button', { name: '지금 외부 문서에 넣기', exact: true }).click();
    await expect.poll(() => fs.readFileSync(output, 'utf8')).toBe('기존\n이전 답변: 한글😀');
    assert(!(fs.readFileSync(output, 'utf8')).includes('최근 답변'));
    // Enable live output directly in the selected-answer dialog; it closes and the persistent bar reflects it.
    await dialog.getByRole('button', { name: '외부 실시간 작성 켜기', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const bar = page.getByRole('region', { name: '외부 문서 작성', exact: true });
    await expect(bar.getByRole('button', { name: '외부 실시간 작성 끄기', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await bar.getByRole('button', { name: '외부 실시간 작성 끄기', exact: true }).click();
    await expect(bar.getByRole('button', { name: '외부 실시간 작성 켜기', exact: true })).toHaveAttribute('aria-pressed', 'false');
    console.log('PASS native UI light/dark contrast, selected older answer, dialog enables live writing, persistent on/off controls');
    await bar.getByRole('button', { name: '외부 실시간 작성 켜기', exact: true }).click();
    await expect(bar.getByRole('button', { name: '외부 실시간 작성 끄기', exact: true })).toBeVisible();
    await bar.getByRole('button', { name: '브릿지 연결 / 변경', exact: true }).click();
    await expect(page.getByLabel('외부 답변 전송 방식', { exact: true })).toHaveValue('stream');
    await page.getByLabel('브릿지 출력 형식', { exact: true }).selectOption('plain');
    await page.getByRole('button', { name: '설정 닫기', exact: true }).click(); await page.locator('.composer__input').click(); await page.locator('.composer__input').fill('스트리밍 시험'); await page.locator('.composer__send').click();
    await expect.poll(() => fs.readFileSync(output, 'utf8')).toContain('실시간');
    assert.equal(await page.evaluate(() => window.fixtureFinished), false, 'external file must update before model completion');
    await page.locator('.composer__document-trigger').click();
    await page.getByRole('button', { name: '전송 일시 중지', exact: true }).click(); const paused = fs.readFileSync(output, 'utf8');
    await page.waitForFunction(() => window.fixtureFinished); await sleep(200); assert.equal(fs.readFileSync(output, 'utf8'), paused);
    await page.getByRole('button', { name: '전송 재개', exact: true }).click();
    await expect.poll(() => fs.readFileSync(output, 'utf8')).toContain('실시간 브릿지 완료');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('lemonade:conversations'))).toContain('실시간 브릿지 완료');
    await page.getByRole('button', { name: '설정 닫기', exact: true }).click();
    await page.locator('.composer__input').fill('끄기 중에도 내부 답변 유지'); await page.locator('.composer__send').click();
    const beforeStop = fs.readFileSync(output, 'utf8');
    await expect.poll(() => fs.readFileSync(output, 'utf8').length).toBeGreaterThan(beforeStop.length);
    await bar.getByRole('button', { name: '외부 실시간 작성 끄기', exact: true }).click();
    await page.waitForFunction(() => window.fixtureFinished); await sleep(300);
    await expect.poll(async () => (await request({ action: 'status' })).result.sessions.length).toBe(0);
    const stopped = fs.readFileSync(output, 'utf8'); await sleep(300); assert.equal(fs.readFileSync(output, 'utf8'), stopped);
    assert((await page.evaluate(() => localStorage.getItem('lemonade:conversations'))).includes('실시간 브릿지 완료'));
    console.log('PASS persistent off button cancels active external transmission while model and internal history continue');
    if (process.env.LEMONADE_BRIDGE_FILE_TEST === '1') {
      const helper = path.join(root, '.test-work/bridge/BridgeTests.exe');
      const file = path.join(evidence, `closed-document-${Date.now()}.hwp`);
      const make = spawnSync(helper, ['fixture', file], { encoding: 'utf8', timeout: 20000, windowsHide: true });
      assert.equal(make.status, 0, make.stderr || make.stdout);
      const initial = fs.readFileSync(file).toString('base64');
      await page.evaluate(() => { window.fixtureChunks = ['# 모형적합도\n\n**한글', ' 강조**와 α β χ².\n\n| 항목 | 값 |\n|---|---|\n', '| 검증 | 표의 한글 |\n']; });
      await bar.getByRole('button', { name: '브릿지 연결 / 변경', exact: true }).click();
      await expect(page.getByRole('button', { name: '파일 불러와서 작성', exact: true })).toBeVisible();
      // Supply the OS chooser's result directly; Windows may deny foreground/accessibility automation.
      // The real Tauri command, broker, document API, backup and file writer are exercised unchanged.
      const load = await request({ action: 'bindFile', path: file }); assert(load.ok, JSON.stringify(load)); const loadedBinding = load.result; assert(loadedBinding.background);
      await expect.poll(async () => (await page.getByLabel('연결된 작성 영역', { exact: true }).locator('option').allTextContents()).some(text => text.includes(path.basename(file)))).toBe(true);
      await page.getByLabel('연결된 작성 영역', { exact: true }).selectOption(loadedBinding.id);
      await page.getByLabel('브릿지 대상 종류', { exact: true }).selectOption('hwp');
      await page.getByText('문서 화면 없이 작성 · 답변 완료 시 저장', { exact: true }).waitFor();
      await page.getByLabel('브릿지 출력 형식', { exact: true }).selectOption('rich');
      await page.getByRole('button', { name: '외부 실시간 작성 시작', exact: true }).click();
      await page.evaluate(async () => { try { window.clipboardBeforeStream = await window.__TAURI_INTERNALS__.invoke('plugin:clipboard-manager|read_text'); } catch { window.clipboardBeforeStream = null; } });
      await page.locator('.composer__input').fill('파일을 미리 열지 않고 한글로 작성'); await page.locator('.composer__send').click();
      await expect.poll(async () => (await request({ action: 'status' })).result.sessions.find(session => session.bindingId === loadedBinding.id), { timeout: 8000 }).toBeTruthy();
      const activeSession = (await request({ action: 'status' })).result.sessions.find(session => session.bindingId === loadedBinding.id); assert(activeSession);
      const id = activeSession.id;
      await page.waitForFunction(() => window.fixtureFinished);
      await expect.poll(() => fs.readFileSync(file).toString('base64'), { timeout: 30000 }).not.toBe(initial);
      const complete = await request({ action: 'inspect', sessionId: id }); assert(complete.ok, JSON.stringify(complete));
      assert.equal(complete.result.state, 'complete'); assert.equal(complete.result.documentSaved, true); assert.equal(complete.result.warning, '');
      assert(complete.result.appendWrites >= 2); assert.equal(complete.result.replacementWrites, 0); assert.equal(complete.result.clipboardUsed, false);
      const expectedLength = await page.evaluate(() => window.fixtureChunks.join('').length); assert.equal(complete.result.writtenCharacters, expectedLength);
      const unchanged = await page.evaluate(async () => { try { return window.clipboardBeforeStream === await window.__TAURI_INTERNALS__.invoke('plugin:clipboard-manager|read_text'); } catch { return window.clipboardBeforeStream === null; } }); assert(unchanged, 'Streaming must not modify the system clipboard');
      const inspect = spawnSync(helper, ['inspect', file], { encoding: 'utf8', timeout: 20000, windowsHide: true }); assert.equal(inspect.status, 0, inspect.stderr || inspect.stdout);
      const saved = JSON.parse(inspect.stdout).text; assert(saved.includes('기존 본문 보존') && saved.includes('한글 강조') && saved.includes('표의 한글') && saved.includes('α β χ²')); assert(!saved.includes('\ufffd'));
      assert(fs.existsSync(loadedBinding.backupPath));
      await request({ action: 'unbind', bindingId: loadedBinding.id });
      console.log('PASS installed HWP file UI: hidden load, exact Korean/Greek/table after completion, original backup, verified save and reopen');
      console.log(`PASS true streaming audit: append=${complete.result.appendWrites}, replacements=${complete.result.replacementWrites}, input=${complete.result.writtenCharacters} chars, clipboard unchanged`);
    }
    const status = await request({ action: 'status' }); assert(status.ok); assert(status.result.bindings.some(b => b.id === result.result.id));
    await page.screenshot({ path: path.join(evidence, 'document-bridge-native.png'), fullPage: true });
    console.log('PASS native UI live SSE -> external file before completion, pause across model completion, resume, persistent binding, internal answer');
  } finally { child?.kill(); if (browser) await Promise.race([browser.close().catch(() => {}), sleep(2000)]); }
})().catch(e => { console.error(e); process.exitCode = 1; });
