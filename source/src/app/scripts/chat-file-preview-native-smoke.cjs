const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../../..');
const evidence = path.join(root, '.test-work', 'chat-file-preview');
const debugPort = Number(process.env.LEMONADE_SMOKE_CDP_PORT || 9228);
fs.mkdirSync(evidence, { recursive: true });
const fixture = {
  id: 'chat-file-preview-test', title: '다운로드 검증', updatedAt: 1000, model: null,
  messages: [{ role: 'user', content: '프로그램을 만들어 주세요' }, {
    role: 'assistant', content: '```python filename=src/main.py\nprint("안녕")\n```',
    toolCalls: [{ name: 'write_project_files', args: 'files: [object Object]', rawArgs: JSON.stringify({ files: [{ name: 'README.md', content: '# 사용법\n테스트', expectedContent: null }] }), result: 'saved', status: 'done' }],
  }],
};

(async () => {
  const profile = path.join(evidence, `profile-${Date.now()}-${process.pid}`);
  const executable = path.join(root, 'payload/app/lemonade-app.exe');
  const child = spawn(executable, [], { windowsHide: true, stdio: 'ignore', env: {
    ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --enable-automation`,
  } });
  let browser;
  try {
    for (let attempt = 0; attempt < 60; attempt++) {
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(browser, 'Native test WebView2 did not start');
    const session = await browser.newBrowserCDPSession();
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(args.some(arg => arg.toLowerCase().includes(profile.toLowerCase())), 'Expected isolated profile');
    const page = browser.contexts()[0].pages()[0];
    const model = 'file-agent-test';
    await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: { status: 'ok', version: 'test', model_loaded: model, all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', input_modalities: ['text'], output_modalities: ['text'], recipe_options: { ctx_size: 8192 } }] } }));
    await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [{ id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'], input_modalities: ['text'], output_modalities: ['text'] }] } }));
    await page.route(/\/api\/v1\/models\/[^/]+\/runtime(?:\?.*)?$/, route => route.fulfill({ json: { ctx_size: 8192 } }));
    await page.waitForURL(/tauri\.localhost/);
    await page.getByRole('navigation', { name: 'Primary', exact: true }).waitFor();
    await page.addInitScript(() => {
      const original = window.fetch.bind(window);
      window.fetch = (input, options) => new URL(String(input), location.href).pathname === '/restore_project'
        ? Promise.resolve(new Response('null', { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } }))
        : original(input, options);
    });
    await page.evaluate(fixture => {
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
      localStorage.setItem('lemonade:mcp_enabled', 'false');
      localStorage.setItem('lemonade:chat_thinking_mode', 'off');
      localStorage.removeItem('lemonade:installed_skills');
      location.hash = '#/chat';
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^다운로드 검증,/ }).click();

    await page.locator('.generated-files__preview summary').filter({ hasText: 'README.md' }).click();
    assert.equal(await page.getByLabel('README.md 미리보기', { exact: true }).textContent(), '# 사용법\n테스트');
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.__exportCalls = [];
      window.__exportBase = null;
      window.__chatExportFiles = {};
      const commands = new Set(['restore_chat_export_folder', 'select_chat_export_folder', 'create_chat_export_folder', 'write_project_files', 'list_project_directory', 'list_project_files', 'read_project_file']);
      window.fetch = async (input, options) => {
        const url = new URL(String(input), location.href);
        const command = decodeURIComponent(url.pathname.slice(1));
        if (url.hostname !== 'ipc.localhost' || !commands.has(command)) return original(input, options);
        const args = JSON.parse(options.body || '{}');
        window.__exportCalls.push({ command, args });
        let result = null;
        if (command === 'write_project_files') window.__chatExportFiles = Object.fromEntries(args.files.map(file => [file.name, file.content]));
        if (command === 'list_project_files') result = { files: Object.keys(window.__chatExportFiles), truncated: false };
        if (command === 'list_project_directory') result = { entries: [], total: 0, nextOffset: null };
        if (command === 'read_project_file') result = window.__chatExportFiles[args.name];
        if (command === 'restore_chat_export_folder') result = window.__exportBase;
        if (command === 'select_chat_export_folder') result = window.__exportBase = { id: 'downloads', path: 'C:/Downloads' };
        if (command === 'create_chat_export_folder') result = { id: 'new-folder', path: 'C:/Downloads/Lemonade Chat/' + args.name };
        return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } });
      };
    });
    const open = page.getByRole('button', { name: 'Chat 새 폴더에 저장 (2)', exact: true });
    const panel = page.getByRole('group', { name: '새 폴더 저장 설정', exact: true });
    await open.click();
    const allow = panel.getByRole('button', { name: '폴더 생성·저장 허용', exact: true });
    assert.equal(await allow.isDisabled(), true);
    await panel.getByRole('button', { name: '기본 저장 위치 선택', exact: true }).click();
    await panel.getByRole('textbox', { name: '새 폴더 이름', exact: true }).fill('잠재계층분석');
    assert.equal(await page.evaluate(() => window.__exportCalls.filter(c => c.command === 'create_chat_export_folder').length), 0);
    await panel.getByRole('button', { name: '취소', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__exportCalls.filter(c => c.command === 'write_project_files').length), 0);
    await open.click();
    await panel.getByRole('button', { name: '기본 저장 위치 변경', exact: true }).waitFor();
    await allow.click();
    await page.getByText('C:/Downloads/Lemonade Chat/잠재계층분석에 2개 파일을 저장했습니다.', { exact: true }).waitFor();
    const writes = await page.evaluate(() => window.__exportCalls.filter(c => c.command === 'create_chat_export_folder' || c.command === 'write_project_files'));
    assert.deepEqual(writes.map(c => c.command), ['create_chat_export_folder', 'write_project_files']);
    assert.equal(writes[0].args.id, 'downloads');
    assert.equal(writes[1].args.id, 'new-folder');
    assert.equal(writes[1].args.files.length, 2);
    await page.screenshot({ path: path.join(evidence, 'chat-file-preview-folder-save.png') });
    console.log('Native chat file UI: preview, initial location selection, cancel without writes, remembered base, explicit create/save approval and new-folder routing passed (host mocked).');
  } finally {
    if (browser) await browser.close();
    child.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
