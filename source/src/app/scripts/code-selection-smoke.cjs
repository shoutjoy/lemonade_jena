const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const native = process.env.LEMONADE_SELECTION_NATIVE === '1';
const realModel = process.env.LEMONADE_SELECTION_REAL_MODEL;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../..');
const dist = process.env.LEMONADE_SELECTION_RENDERER_DIR || path.resolve(__dirname, '../dist/renderer');
const evidence = path.join(root, '.test-work/code-selection');
fs.mkdirSync(evidence, { recursive: true });
const files = [
  { name: 'src/main.py', content: '# 파이썬 파일\nprint("안녕")\n' },
  { name: 'app.js', content: 'document.body.dataset.executed = "yes";' },
  { name: 'index.html', content: '<!doctype html><html><head><link rel="stylesheet" href="style.css"><link rel="stylesheet" href="theme.style"></head><body><h1>테스트 앱</h1><script src="app.js"></script><script>document.body.dataset.executed="yes"</script><iframe src="https://example.invalid"></iframe></body></html>' },
  { name: 'style.css', content: 'h1 { color: rgb(240, 20, 30); }' },
  { name: 'theme.style', content: 'h1 { font-size: 32px; }' },
  { name: 'README.md', content: '텍스트 문서를 볼 수 있습니다.' },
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
    const model = realModel || 'code-selection-test';
    const requests = [];
    let replacement = '';
    let replyMode = 'tool';
    let awaitingFollowup = false;
    await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: { status: 'ok', version: 'test', model_loaded: model, all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', input_modalities: ['text'], output_modalities: ['text'], recipe_options: { ctx_size: 8192 } }] } }));
    await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [{ id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'], input_modalities: ['text'], output_modalities: ['text'] }] } }));
    await page.route(/\/api\/v1\/models\/[^/]+\/runtime(?:\?.*)?$/, route => route.fulfill({ json: { ctx_size: 8192 } }));
    await page.route(/\/api\/v1\/downloads(?:\?.*)?$/, route => route.fulfill({ json: [] }));
    await page.route(/\/api\/v1\/system-info(?:\?.*)?$/, route => route.fulfill({ json: {} }));
    await page.route(/\/internal\/config(?:\?.*)?$/, route => route.fulfill({ json: {} }));
    await page.route(/\/api\/v1\/chat\/completions$/, async route => {
      const body = route.request().postDataJSON();
      requests.push(body);
      if (realModel) {
        const response = await route.fetch({ postData: JSON.stringify({ ...body, model: realModel }), timeout: 60000 });
        await route.fulfill({ response }); return;
      }
      if (replyMode === 'unsupported' && body.tools?.length) {
        await route.fulfill({ status: 400, json: { error: { message: 'tools are not supported by this model' } } }); return;
      }
      if (replyMode === 'slow') await new Promise(resolve => setTimeout(resolve, 1000));
      let delta;
      let finish = 'stop';
      if (replyMode === 'tool' && !awaitingFollowup) {
        awaitingFollowup = true;
        await new Promise(resolve => setTimeout(resolve, 150));
        delta = { tool_calls: [{ index: 0, id: `edit-${requests.length}`, type: 'function', function: { name: 'replace_selected_text', arguments: JSON.stringify({ replacement }) } }] };
        finish = 'tool_calls';
      } else delta = { content: replyMode === 'tool' ? '수정 완료.\n```bash\npip install wrong-example\n```' : replyMode === 'invalid' ? '```bash\npip install docx2pdf\n```' : JSON.stringify({ replacement }) };
      await route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] }) + '\n\ndata: [DONE]\n\n' });
    });
    if (!native) await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.addInitScript(fixture => {
      if (localStorage.getItem('lemonade:selection-test-seeded')) return;
      localStorage.setItem('lemonade:selection-test-seeded', 'true');
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
      localStorage.setItem('lemonade:mcp_enabled', 'false');
      localStorage.setItem('lemonade:chat_thinking_mode', 'off');
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^코드 작업실 검증,/ }).click();
    if (process.env.LEMONADE_DOCUMENT_ONLY === '1') {
      await page.getByRole('button', { name: '새 문서', exact: true }).click();
      const workspace = page.getByRole('region', { name: '코드 작업실', exact: true });
      const editor = workspace.getByRole('textbox', { name: '코드 파일 내용', exact: true });
      await editor.fill('앞부분\n뒷부분');
      await editor.evaluate(node => { node.focus(); node.setSelectionRange(1, 1); });
      const actions = page.locator('[aria-label="답변 문서 넣기"]').first();
      await actions.getByRole('button', { name: '한 줄 아래', exact: true }).click();
      assert.equal(await editor.inputValue(), '앞부분\n파일을 열어 보세요.\n뒷부분');
      await actions.getByRole('button', { name: '문서 맨 아래', exact: true }).click();
      assert.equal(await editor.inputValue(), '앞부분\n파일을 열어 보세요.\n뒷부분파일을 열어 보세요.');
      await editor.fill('앞뒤');
      await editor.evaluate(node => { node.focus(); node.setSelectionRange(1, 1); });
      await actions.getByRole('button', { name: '← 커서 위치', exact: true }).click();
      assert.equal(await editor.inputValue(), '앞파일을 열어 보세요.뒤');
      await editor.evaluate(node => { node.focus(); node.setSelectionRange(0, node.value.length); });
      await actions.getByRole('button', { name: '선택 영역 대체', exact: true }).click();
      assert.equal(await editor.inputValue(), '파일을 열어 보세요.');
      await page.getByRole('button', { name: '새 문서', exact: true }).click();
      assert.equal(await editor.inputValue(), '');
      await workspace.getByRole('tab', { name: '문서-1.md *', exact: true }).click();
      await workspace.getByRole('button', { name: '편집', exact: true }).click();
      assert.equal(await editor.inputValue(), '파일을 열어 보세요.');
      await page.screenshot({ path: path.join(evidence, native ? 'document-native.png' : 'document-browser.png') });
      console.log('Document UI passed: new Markdown tabs, remembered cursor, replace, line below, append, preserved original tab.');
      return;
    }
    await page.getByRole('button', { name: '모든 파일 열기 (7)', exact: true }).click();
    const workspace = page.getByRole('region', { name: '코드 작업실', exact: true });
    await workspace.getByRole('tab', { name: 'README.md', exact: true }).click();
    await workspace.getByRole('button', { name: '편집', exact: true }).click();
    const editor = workspace.getByRole('textbox', { name: '코드 파일 내용', exact: true });
    const selected = ['## 주의사항', '', '- docx2pdf 라이브러리가 필요합니다.', '- 변환 속도는 CPU 성능에 따라 다릅니다.', '', '```bash', 'pip install docx2pdf', '```', ''].join('\n');
    const original = '# outside-context\n' + selected + '# untouched\n';
    await editor.fill(original);
    await page.evaluate(() => window.addEventListener('lemonade:import-code-selection', event => { window.__lastCodeSelection = event.detail; }));
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(node.value.indexOf('## 주의사항'), node.value.indexOf('# untouched')); });
    await editor.press('Control+l');
    const attachment = page.locator('.composer').getByRole('group', { name: '선택 코드 압축 첨부' });
    await attachment.waitFor();
    assert.match(await attachment.textContent(), /README.md/);
    assert.equal(await page.locator('.composer__input').inputValue(), '');
    assert.equal(await page.locator('.composer__input').evaluate(node => node === document.activeElement), true);
    if (native) {
      const compressed = await page.evaluate(() => window.__lastCodeSelection.gzip);
      assert.equal(require('node:zlib').gunzipSync(Buffer.from(compressed, 'base64')).toString(), selected);
    } else {
      const downloadEvent = page.waitForEvent('download');
      await attachment.getByRole('button', { name: '압축 파일 저장', exact: true }).click();
      const download = await downloadEvent;
      const compressed = path.join(evidence, download.suggestedFilename());
      await download.saveAs(compressed);
      assert.equal(require('node:zlib').gunzipSync(fs.readFileSync(compressed)).toString(), selected);
    }
    const lastResult = () => page.locator('.message--assistant').last().getByRole('group', { name: '원문 수정 에이전트 결과' });
    const sendEdit = async (text, switchFile = false) => {
      const count = await page.locator('.message--assistant').count();
      awaitingFollowup = false;
      await page.locator('.composer__input').fill(text);
      await page.locator('.composer__send').click();
      if (switchFile) await workspace.getByRole('tab', { name: 'app.js', exact: true }).click();
      await require('@playwright/test').expect.poll(() => page.locator('.message--assistant').count(), { timeout: realModel ? 90000 : 5000 }).toBeGreaterThan(count);
      await lastResult().waitFor({ timeout: realModel ? 120000 : 30000 });
    };
    replacement = realModel ? selected.replace('CPU 성능', 'PC 성능') : selected.replace('CPU 성능', '컴퓨터 성능').replace('라이브러리가 필요합니다.', '라이브러리를 먼저 설치하세요.');
    await sendEdit(realModel ? '선택 영역에서 CPU 성능을 PC 성능으로 바꾸고 나머지는 한 글자도 변경하지 마세요. 원래 문서에 바로 적용하세요.' : '선택한 주의사항을 알기 쉽게 수정해 주세요. 설치 예제는 유지하세요.', true);
    await require('@playwright/test').expect(editor).toHaveValue('# outside-context\n' + replacement + '# untouched\n');
    assert.match(await lastResult().textContent(), /원문 수정 완료/);
    assert.equal(await workspace.getByRole('tab').count(), 7);
    assert.equal(await page.locator('.message--assistant').last().getByRole('group', { name: '다운로드 파일', exact: true }).count(), 0);
    assert.equal(await page.locator('.message--assistant').last().getByRole('button', { name: /문서 넣기|file-1.*열기|ZIP 다운로드/ }).count(), 0);
    if (!realModel) assert.equal(requests.length, 2);
    assert.deepEqual(requests[0].tools.map(tool => tool.function.name), ['replace_selected_text']);
    const firstPrompt = JSON.stringify(requests[0].messages);
    assert.ok(firstPrompt.includes('주의사항'));
    assert.ok(!firstPrompt.includes('outside-context'));
    assert.ok(!firstPrompt.includes('untouched'));
    assert.ok(!firstPrompt.includes('gzip'));
    if (!realModel) assert.ok(requests[1].messages.some(message => message.role === 'tool' && message.content.includes('applied')));
    await attachment.waitFor();
    assert.equal(require('node:zlib').gunzipSync(Buffer.from(await page.evaluate(() => window.__lastCodeSelection.gzip), 'base64')).toString(), selected);
    await page.screenshot({ path: path.join(evidence, 'agent-original-edit.png') });
    if (realModel) { console.log(`Real model ${realModel}: original Markdown selection edited in place, exact requested replacement, unrelated text preserved, no file creation/downloads. Tool result observed: ${requests.some(request => request.messages.some(message => message.role === 'tool' && message.content.includes('applied')))}`); return; }
    const firstReplacement = replacement;
    replyMode = 'json';
    replacement = replacement.replace('컴퓨터 성능', 'PC 성능');
    await sendEdit('컴퓨터라는 표현을 PC로 다시 바꿔 주세요.');
    await require('@playwright/test').expect(editor).toHaveValue('# outside-context\n' + replacement + '# untouched\n');
    assert.ok(JSON.stringify(requests.at(-1).messages).includes('컴퓨터 성능'));
    await lastResult().getByRole('button', { name: '에이전트 수정 되돌리기', exact: true }).click();
    await require('@playwright/test').expect(editor).toHaveValue('# outside-context\n' + firstReplacement + '# untouched\n');
    await attachment.getByRole('button', { name: '코드 첨부 제거', exact: true }).click();
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(node.value.indexOf('## 주의사항'), node.value.indexOf('# untouched')); });
    await editor.press('Control+l');
    replyMode = 'invalid';
    const beforeInvalid = await editor.inputValue();
    await sendEdit('주의사항을 더 고쳐 주세요.');
    assert.match(await lastResult().textContent(), /원문 수정 미적용/);
    assert.equal(await editor.inputValue(), beforeInvalid);
    assert.equal(await page.locator('.message--assistant').last().getByRole('group', { name: '다운로드 파일', exact: true }).count(), 0);
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(node.value.indexOf('## 주의사항'), node.value.indexOf('# untouched')); });
    await editor.press('Control+l');
    await attachment.waitFor();
    replyMode = 'slow'; replacement = '취소되면 반영하면 안 됩니다.';
    const beforeStop = await editor.inputValue();
    await page.locator('.composer__input').fill('취소 검증용 수정 요청');
    await page.locator('.composer__send').click();
    await page.locator('.composer__stop').click();
    await lastResult().waitFor();
    assert.match(await lastResult().textContent(), /원문 수정 미적용/);
    await page.waitForTimeout(1200);
    assert.equal(await editor.inputValue(), beforeStop);
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(node.value.indexOf('## 주의사항'), node.value.indexOf('# untouched')); });
    await editor.press('Control+l');
    await attachment.waitFor();
    await editor.fill('changed after import');
    const requestCount = requests.length;
    await page.locator('.composer__input').fill('다시 수정해 주세요');
    await page.locator('.composer__send').click();
    await page.getByText(/가져온 뒤 원문이 변경되었습니다/).last().waitFor();
    assert.equal(await editor.inputValue(), 'changed after import');
    assert.equal(requests.length, requestCount);
    await editor.fill('const answer = 1;');
    await editor.evaluate(node => { node.focus(); node.setSelectionRange(15, 16); });
    await editor.press('Control+l');
    replyMode = 'unsupported'; replacement = '2\n';
    await sendEdit('숫자를 2로 수정해 주세요');
    await require('@playwright/test').expect(editor).toHaveValue('const answer = 2;');
    assert.ok(!requests.at(-1).tools?.length);
    assert.ok(requests.at(-1).messages.some(message => message.role === 'system' && message.content.includes('editing agent')));
    await attachment.getByRole('button', { name: '코드 첨부 제거', exact: true }).click();
    await workspace.locator('input[type=file]').setInputFiles({ name: 'windows.txt', mimeType: 'text/plain', buffer: Buffer.from('outside\r\nselected\r\nsuffix\r\n') });
    await workspace.getByRole('tab', { name: 'windows.txt', exact: true }).waitFor();
    await workspace.locator('.code-workspace__source code').evaluate(node => {
      const range = document.createRange(); range.setStart(node.firstChild, 8); range.setEnd(node.firstChild, 17);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      node.parentElement.focus();
    });
    await workspace.locator('.code-workspace__source').press('Control+l');
    await attachment.waitFor();
    assert.equal(require('node:zlib').gunzipSync(Buffer.from(await page.evaluate(() => window.__lastCodeSelection.gzip), 'base64')).toString(), 'selected\r\n');
    replyMode = 'json'; replacement = 'replaced\n';
    await sendEdit('선택 부분을 replaced로 수정해 주세요');
    await require('@playwright/test').expect(editor).toHaveValue('outside\nreplaced\nsuffix\n');
    await workspace.getByRole('button', { name: '코드 보기', exact: true }).click();
    await workspace.locator('.code-workspace__source code').evaluate(node => { const selection = window.getSelection(); selection.removeAllRanges(); selection.collapse(node.firstChild, 0); });
    const previousImport = await page.evaluate(() => window.__lastCodeSelection.id);
    await workspace.getByRole('button', { name: '선택 가져오기 (Ctrl+L)', exact: true }).click();
    await page.waitForFunction(id => window.__lastCodeSelection?.id !== id, previousImport);
    await attachment.waitFor();
    assert.equal(require('node:zlib').gunzipSync(Buffer.from(await page.evaluate(() => window.__lastCodeSelection.gzip), 'base64')).toString(), 'outside\r\nreplaced\r\nsuffix\r\n');
    await attachment.getByRole('button', { name: '코드 첨부 제거', exact: true }).click();
    await workspace.getByRole('button', { name: '편집', exact: true }).click();
    await editor.fill('x'.repeat(12001));
    await editor.press('Control+l');
    await workspace.getByText(/12,000자까지 가져옵니다/).waitFor();
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^코드 작업실 검증,/ }).click();
    assert.ok(await page.getByRole('group', { name: '원문 수정 에이전트 결과' }).count() >= 4);
    const historicalResult = page.getByRole('group', { name: '원문 수정 에이전트 결과' }).filter({ has: page.getByRole('button', { name: '에이전트 수정 되돌리기', exact: true }) }).first();
    await historicalResult.getByRole('button', { name: '에이전트 수정 되돌리기', exact: true }).click();
    await historicalResult.getByText(/문서가 변경되었거나 대상이 닫혀|코드 작업실을 열고 Ctrl\+L로 다시 가져와/).waitFor();
    console.log('Selection agent: real edit tool loop, original Markdown with nested fences, no new files/downloads, follow-up edits, pinned target after tab switch, undo, cancellation, strict text-only fallback, unsupported-tools fallback, stale-source protection, inline/CRLF edits, gzip roundtrip and persisted result passed.');
  } finally {
    if (browser) await browser.close();
    child?.kill();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
