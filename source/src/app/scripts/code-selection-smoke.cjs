const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const native = process.env.LEMONADE_SELECTION_NATIVE === '1';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../..');
const dist = path.resolve(__dirname, '../dist/renderer');
const evidence = path.join(root, '.test-work/code-selection');
fs.mkdirSync(evidence, { recursive: true });
const files = [
  { name: 'src/main.py', content: '# 파이썬 파일\nprint("안녕")\n' },
  { name: 'app.js', content: 'document.body.dataset.executed = "yes";' },
  { name: 'index.html', content: '<!doctype html><html><head><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="theme.style"></head><body><h1>테스트 앱</h1><script src="app.js"></script><script>document.body.dataset.executed="yes"</script><iframe src="https://example.invalid"></iframe></body></html>' },
  { name: 'style.css', content: 'h1 { color: rgb(240, 20, 30); }' },
  { name: 'theme.style', content: 'h1 { font-size: 32px; }' },
  { name: 'readme.txt', content: '텍스트 문서를 볼 수 있습니다.' },
  { name: 'run.bat', content: '@echo off\r\necho Hello\r\n' },
];
const fixture = { id: 'code-workspace-test', title: '코드 작업실 검증', updatedAt: 1000, model: null, messages: [
  { role: 'user', content: '앱 파일을 만들어 주세요' },
  { role: 'assistant', content: '파일을 열어 보세요.', toolCalls: [{ name: 'create_download', args: '', result: 'ready', status: 'done', generatedFiles: files }] },
] };
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const filename = path.resolve(dist, pathname === '/' ? 'index.html' : '.' + pathname);
  if (!filename.startsWith(dist + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.woff2': 'font/woff2' })[path.extname(filename)] || 'application/octet-stream' });
  fs.createReadStream(filename).pipe(res);
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  let child;
  try {
    if (native) {
      const port = Number(process.env.LEMONADE_SELECTION_CDP_PORT || 9234);
      const profile = path.join(evidence, `native-profile-${Date.now()}-${process.pid}`);
      child = spawn(path.join(root, 'payload/app/lemonade-app.exe'), [], { windowsHide: true, stdio: 'ignore', env: {
        ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --enable-automation`,
      } });
      for (let attempt = 0; attempt < 60; attempt++) {
        try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
        catch { await new Promise(resolve => setTimeout(resolve, 500)); }
      }
      assert.ok(browser, 'Native selection test WebView2 did not start');
      const session = await browser.newBrowserCDPSession();
      const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
      assert.ok(args.some(arg => arg.toLowerCase().includes(profile.toLowerCase())), 'Expected isolated test profile');
    } else browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = native ? browser.contexts()[0].pages()[0] : await browser.newPage({ acceptDownloads: true, viewport: { width: 1600, height: 1050 } });
    if (native) await page.waitForURL(/tauri\.localhost/);
    if (native) await page.addInitScript(() => {
      const original = window.fetch.bind(window);
      window.fetch = (input, options) => new URL(String(input), location.href).pathname === '/restore_project'
        ? Promise.resolve(new Response('null', { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } }))
        : original(input, options);
    });
    const model = 'code-selection-test';
    const requests = [];
    let reply = '```python\nprint("changed")\n```';
    await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: { status: 'ok', version: 'test', model_loaded: model, all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', input_modalities: ['text'], output_modalities: ['text'], recipe_options: { ctx_size: 8192 } }] } }));
    await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [{ id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'], input_modalities: ['text'], output_modalities: ['text'] }] } }));
    await page.route(/\/api\/v1\/models\/[^/]+\/runtime(?:\?.*)?$/, route => route.fulfill({ json: { ctx_size: 8192 } }));
    await page.route(/\/api\/v1\/chat\/completions$/, async route => {
      requests.push(route.request().postDataJSON());
      await route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: reply }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n' });
    });
    if (!native) await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.evaluate(fixture => {
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
      localStorage.setItem('lemonade:mcp_enabled', 'false');
      localStorage.setItem('lemonade:chat_thinking_mode', 'off');
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^코드 작업실 검증,/ }).click();
    await page.getByRole('button', { name: '모든 파일 열기 (7)', exact: true }).click();
    const workspace = page.getByRole('region', { name: '코드 작업실', exact: true });
    await workspace.getByRole('tab', { name: 'main.py', exact: true }).click();
    await workspace.getByRole('button', { name: '편집', exact: true }).click();
    const editor = workspace.getByRole('textbox', { name: '코드 파일 내용', exact: true });
    const original = '# outside-context\nprint("before")\n# untouched\n';
    await editor.fill(original);
    await page.evaluate(() => window.addEventListener('lemonade:import-code-selection', event => { window.__lastCodeSelection = event.detail; }));
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(node.value.indexOf('print'), node.value.indexOf('# untouched')); });
    await editor.press('Control+l');
    const attachment = page.locator('.composer').getByRole('group', { name: '선택 코드 압축 첨부' });
    await attachment.waitFor();
    assert.match(await attachment.textContent(), /main.py · 2~2줄/);
    assert.equal(await page.locator('.composer__input').inputValue(), '');
    assert.equal(await page.locator('.composer__input').evaluate(node => node === document.activeElement), true);
    if (native) {
      const compressed = await page.evaluate(() => window.__lastCodeSelection.gzip);
      assert.equal(require('node:zlib').gunzipSync(Buffer.from(compressed, 'base64')).toString(), 'print("before")\n');
    } else {
    const downloadEvent = page.waitForEvent('download');
    await attachment.getByRole('button', { name: '압축 파일 저장', exact: true }).click();
    const download = await downloadEvent;
    const compressed = path.join(evidence, download.suggestedFilename());
    await download.saveAs(compressed);
    assert.equal(require('node:zlib').gunzipSync(fs.readFileSync(compressed)).toString(), 'print("before")\n');
    }
    await page.locator('.composer__input').fill('출력 문구를 changed로 수정해 주세요');
    await page.locator('.composer__send').click();
    const replace = page.getByRole('button', { name: /^선택 영역 대체 ·/ }).last();
    await replace.waitFor();
    assert.equal(requests.length, 1);
    const request = requests[0];
    const prompt = JSON.stringify(request.messages);
    assert.ok(prompt.includes('before'));
    assert.ok(!prompt.includes('outside-context'));
    assert.ok(!prompt.includes('untouched'));
    assert.ok(!prompt.includes('gzip'));
    assert.ok(!request.tools?.length);
    await replace.click();
    await page.getByRole('button', { name: '대체 취소', exact: true }).click();
    assert.equal(await editor.inputValue(), original);
    await replace.click();
    await page.getByRole('button', { name: '대체 적용', exact: true }).click();
    await page.getByText('선택 영역을 대체했습니다. 편집기에서 확인 후 Ctrl+S로 저장하세요.', { exact: true }).waitFor();
    assert.equal(await editor.inputValue(), '# outside-context\nprint("changed")\n# untouched\n');
    await page.screenshot({ path: path.join(evidence, 'replacement.png') });
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(0, node.value.indexOf('\n') + 1); });
    await editor.press('Control+l');
    await attachment.waitFor();
    await page.locator('.composer__input').fill('주석을 변경해 주세요');
    await page.locator('.composer__send').click();
    await page.waitForFunction(() => document.querySelectorAll('.message--assistant').length >= 3);
    await page.locator('.message--assistant').last().getByRole('button', { name: /^선택 영역 대체 ·/ }).waitFor();
    await require('@playwright/test').expect(page.getByRole('button', { name: /^선택 영역 대체 ·/ })).toHaveCount(2);
    await editor.fill('externally edited draft');
    await replace.click();
    await page.getByRole('button', { name: '대체 적용', exact: true }).click();
    await page.getByText(/가져온 뒤 원문이 변경되었습니다/).waitFor();
    assert.equal(await editor.inputValue(), 'externally edited draft');
    await page.getByRole('button', { name: '대체 취소', exact: true }).click();
    await editor.fill('x'.repeat(12001));
    await editor.press('Control+l');
    await workspace.getByText(/12,000자까지 가져옵니다/).waitFor();
    await editor.fill('const answer = 1;');
    await workspace.getByRole('button', { name: '코드 보기', exact: true }).click();
    await workspace.locator('.code-workspace__source code').evaluate(node => {
      const range = document.createRange(); range.selectNodeContents(node);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      node.parentElement.focus();
    });
    await workspace.locator('.code-workspace__source').press('Control+l');
    await attachment.waitFor();
    await attachment.getByRole('button', { name: '코드 첨부 제거', exact: true }).click();
    await attachment.waitFor({ state: 'hidden' });

    await workspace.getByRole('button', { name: '편집', exact: true }).click();
    await editor.fill('const answer = 1;');
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(15, 16); });
    await editor.press('Control+l');
    await attachment.waitFor();
    reply = '```text\n2\n```';
    await page.locator('.composer__input').fill('값을 2로 수정해 주세요');
    await page.locator('.composer__send').click();
    await page.waitForFunction(() => document.querySelectorAll('.message--assistant').length >= 4);
    await page.locator('.message--assistant').last().getByRole('button', { name: /^선택 영역 대체 ·/ }).waitFor();
    await require('@playwright/test').expect(page.getByRole('button', { name: /^선택 영역 대체 ·/ })).toHaveCount(3);
    await replace.click();
    await page.getByRole('button', { name: '대체 적용', exact: true }).click();
    await require('@playwright/test').expect(editor).toHaveValue('const answer = 2;');
    await workspace.getByRole('button', { name: '선택 가져오기 (Ctrl+L)', exact: true }).click();
    await attachment.waitFor();
    assert.match(await attachment.textContent(), /1~1줄/);
    await page.screenshot({ path: path.join(evidence, 'compressed-attachment.png') });
    await attachment.getByRole('button', { name: '코드 첨부 제거', exact: true }).click();

    await page.evaluate(() => window.addEventListener('lemonade:import-code-selection', event => { window.__lastCodeSelection = event.detail; }));
    await workspace.locator('input[type=file]').setInputFiles({ name: 'windows.txt', mimeType: 'text/plain', buffer: Buffer.from('outside\r\nselected\r\nsuffix\r\n') });
    await workspace.getByRole('tab', { name: 'windows.txt', exact: true }).waitFor();
    await workspace.locator('.code-workspace__source code').evaluate(node => {
      const range = document.createRange(); range.setStart(node.firstChild, 8); range.setEnd(node.firstChild, 17);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      node.parentElement.focus();
    });
    await workspace.locator('.code-workspace__source').press('Control+l');
    await attachment.waitFor();
    const selection = await page.evaluate(() => window.__lastCodeSelection);
    assert.equal(require('node:zlib').gunzipSync(Buffer.from(selection.gzip, 'base64')).toString(), 'selected\r\n');
    reply = '```text\nreplaced\n```';
    await page.locator('.composer__input').fill('선택 부분을 replaced로 수정해 주세요');
    await page.locator('.composer__send').click();
    await page.waitForFunction(() => document.querySelectorAll('.message--assistant').length >= 5);
    await page.locator('.message--assistant').last().getByRole('button', { name: /^선택 영역 대체 ·/ }).waitFor();
    await require('@playwright/test').expect(page.getByRole('button', { name: /^선택 영역 대체 ·/ })).toHaveCount(4);
    await replace.click();
    await page.getByRole('button', { name: '대체 적용', exact: true }).click();
    await require('@playwright/test').expect(editor).toHaveValue('outside\nreplaced\nsuffix\n');
    await workspace.getByRole('button', { name: '코드 보기', exact: true }).click();
    await workspace.getByRole('button', { name: '선택 가져오기 (Ctrl+L)', exact: true }).click();
    await attachment.waitFor();
    const after = await page.evaluate(() => window.__lastCodeSelection);
    assert.equal(require('node:zlib').gunzipSync(Buffer.from(after.gzip, 'base64')).toString(), 'outside\r\nreplaced\r\nsuffix\r\n');
    await attachment.getByRole('button', { name: '코드 첨부 제거', exact: true }).click();


    await workspace.getByRole('button', { name: '편집', exact: true }).click();
    await editor.fill('prefix SELECT suffix');
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(7, 13); node.dispatchEvent(new Event('select', { bubbles: true })); });
    await page.locator('.composer__input').focus();
    const editDocument = request => page.evaluate(request => {
      let result = 'unhandled';
      window.dispatchEvent(new CustomEvent('lemonade:document-edit', { detail: { ...request, complete: error => { result = error || 'ok'; } } }));
      return result;
    }, request);
    assert.equal(await editDocument({ action: 'insert', mode: 'replace', content: 'NEW' }), 'ok');
    await require('@playwright/test').expect(editor).toHaveValue('prefix NEW suffix');
    assert.match(await editDocument({ action: 'insert', mode: 'replace', content: 'unsafe' }), /대체할 영역/);
    assert.equal(await editDocument({ action: 'insert', mode: 'cursor', content: '!' }), 'ok');
    await require('@playwright/test').expect(editor).toHaveValue('prefix NEW! suffix');
    assert.equal(await editDocument({ action: 'begin', mode: 'append', id: 'stream-test' }), 'ok');
    assert.equal(await editDocument({ action: 'update', id: 'stream-test', content: '\nfirst' }), 'ok');
    await require('@playwright/test').expect(editor).toHaveValue('prefix NEW! suffix\nfirst');
    assert.equal(await editDocument({ action: 'update', id: 'stream-test', content: '\nfirst second' }), 'ok');
    assert.equal(await editDocument({ action: 'end', id: 'stream-test' }), 'ok');
    await require('@playwright/test').expect(editor).toHaveValue('prefix NEW! suffix\nfirst second');
    assert.match(await editDocument({ action: 'update', id: 'stream-test', content: 'late' }), /대상이 닫혔/);
    await editor.fill('AB');
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(1, 1); node.dispatchEvent(new Event('select', { bubbles: true })); });
    await page.locator('.composer__input').focus();
    assert.equal(await editDocument({ action: 'begin', mode: 'cursor', id: 'cursor-stream' }), 'ok');
    assert.equal(await editDocument({ action: 'update', id: 'cursor-stream', content: '안녕' }), 'ok');
    assert.equal(await editDocument({ action: 'end', id: 'cursor-stream' }), 'ok');
    await require('@playwright/test').expect(editor).toHaveValue('A안녕B');
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(1, 3); node.dispatchEvent(new Event('select', { bubbles: true })); });
    await page.locator('.composer__input').focus();
    await page.locator('.composer__input').evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ㅣ', code: 'KeyL', ctrlKey: true, bubbles: true, cancelable: true })));
    await attachment.waitFor();
    assert.equal(require('node:zlib').gunzipSync(Buffer.from((await page.evaluate(() => window.__lastCodeSelection)).gzip, 'base64')).toString(), '안녕');
    await attachment.getByRole('button', { name: '코드 첨부 제거', exact: true }).click();

    await editor.fill('LEFT RIGHT');
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(5, 5); node.dispatchEvent(new Event('select', { bubbles: true })); });
    const answerActions = page.locator('[aria-label="답변 문서 넣기"]').last();
    await answerActions.getByRole('button', { name: '← 커서 위치', exact: true }).click();
    await require('@playwright/test').expect(editor).toHaveValue('LEFT ' + reply + 'RIGHT');
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(0, node.value.length); node.dispatchEvent(new Event('select', { bubbles: true })); });
    await answerActions.getByRole('button', { name: '선택 영역 대체', exact: true }).click();
    await require('@playwright/test').expect(editor).toHaveValue(reply);
    await editor.fill('LIVE:');
    await page.getByRole('combobox', { name: '문서 실시간 입력', exact: true }).selectOption('append');
    reply = '실시간으로 작성된 답변';
    await page.locator('.composer__input').fill('문서에 이어서 작성해 주세요');
    await page.locator('.composer__send').click();
    await require('@playwright/test').expect(editor).toHaveValue('LIVE:' + reply);
    await page.getByText('실시간 입력 완료 · 편집기에서 확인 후 저장하세요.', { exact: true }).waitFor();
    await page.getByRole('combobox', { name: '문서 실시간 입력', exact: true }).selectOption('off');
    await page.screenshot({ path: path.join(evidence, 'document-input.png') });

    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^코드 작업실 검증,/ }).click();
    assert.ok(await page.locator('.message--user').getByRole('group', { name: '선택 코드 압축 첨부' }).count() >= 2);
    await page.getByRole('button', { name: /^선택 영역 대체 ·/ }).last().click();
    await page.getByRole('button', { name: '대체 적용', exact: true }).click();
    await page.getByText(/대체 대상이 만료되었습니다/).waitFor();
    console.log('Code selection: Ctrl+L/IME/global focus, gzip roundtrip, selected-only request, response replacement/cancel, stale draft protection, size limit, highlighted source selection, inline replacement, CRLF, full file import, persistence and expired targets passed. Document input: cursor/replace controls, preserved ranges, cumulative cursor/append streams, ended session protection and chat streaming integration passed.');
  } finally {
    if (browser) await browser.close();
    child?.kill();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
