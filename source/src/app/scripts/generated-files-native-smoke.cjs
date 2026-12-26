const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../../..');
const evidence = path.join(root, '.test-work', 'generated-files');
const debugPort = Number(process.env.LEMONADE_SMOKE_CDP_PORT || 9228);
fs.mkdirSync(evidence, { recursive: true });
const fixture = {
  id: 'generated-files-test', title: '다운로드 검증', updatedAt: 1000, model: null,
  messages: [{ role: 'user', content: '프로그램을 만들어 주세요' }, {
    role: 'assistant', content: '```python filename=src/main.py\nprint("안녕")\n```',
    toolCalls: [{ name: 'create_download', args: '', result: 'ready', status: 'done', generatedFiles: [{ name: 'README.md', content: '# 사용법\n테스트' }] }],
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
    const agentRequests = [];
    await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: { status: 'ok', version: 'test', model_loaded: model, all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', input_modalities: ['text'], output_modalities: ['text'], recipe_options: { ctx_size: 8192 } }] } }));
    await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [{ id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'], input_modalities: ['text'], output_modalities: ['text'] }] } }));
    await page.route(/\/api\/v1\/models\/[^/]+\/runtime(?:\?.*)?$/, route => route.fulfill({ json: { ctx_size: 8192 } }));
    await page.route(/\/api\/v1\/chat\/completions$/, async route => {
      agentRequests.push(route.request().postDataJSON());
      const step = agentRequests.length;
      const name = step === 1 ? 'read_project_file' : 'edit_project_file';
      const args = step === 1 ? { name: 'src/main.py' } : { name: 'src/main.py', oldText: '에이전트 지정 전 저장', newText: '에이전트 도구 저장 완료' };
      const delta = step <= 2 ? { tool_calls: [{ index: 0, id: `agent-call-${step}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } : { content: '지정한 src/main.py 파일을 수정하고 저장했습니다.' };
      await route.fulfill({ contentType: 'text/event-stream', body: 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason: step <= 2 ? 'tool_calls' : 'stop' }] }) + '\n\ndata: [DONE]\n\n' });
    });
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
    await page.getByRole('button', { name: 'README.md 다운로드', exact: true }).waitFor();
    await page.getByRole('button', { name: 'src/main.py 다운로드', exact: true }).waitFor();
    await page.getByRole('button', { name: '코드·파일 ZIP 다운로드 (2)', exact: true }).waitFor();
    await page.getByRole('button', { name: '대화·개발 코드 ZIP 다운로드', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Chat 새 폴더에 저장 (2)', exact: true }).waitFor();
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window);
      const files = {};
      const directories = [];
      window.__projectTestFiles = files;
      const projectInvoke = async (command, args) => {
        if (command === 'plugin:clipboard-manager|write_text') { window.__copiedPath = args.text; return null; }
        if (command === 'restore_project') return null;
        if (command === 'restore_chat_export_folder') return { id: 'export-base', path: 'C:/test-exports' };
        if (command === 'create_chat_export_folder') return { id: 'test-app', path: 'C:/test-exports/generated' };
        if (command === 'forget_project') return null;
        if (command === 'create_project_directory') { directories.push(args.name); return null; }
        if (command === 'mcp_client_action' && args.action === 'list') return [];
        if (command === 'select_project') return { id: 'test-parent', path: 'C:/test-projects' };
        if (command === 'create_project_folder') {
          if (args.name !== 'my-app') throw new Error('Unexpected folder name');
          return { id: 'test-app', path: 'C:/test-projects/my-app' };
        }
        if (command === 'list_project_files') return { files: Object.keys(files), directories, truncated: false };
        if (command === 'list_project_directory') {
          const prefix = args.name ? args.name + '/' : '';
          const entries = new Map();
          for (const name of [...Object.keys(files), ...directories.map(name => name + '/')]) {
            if (!name.startsWith(prefix)) continue;
            const rest = name.slice(prefix.length);
            if (!rest) continue;
            const child = rest.split('/')[0];
            const entry = { name: child, path: prefix + child, kind: rest.includes('/') ? 'directory' : 'file', blockedReason: null };
            entries.set(child, entry);
          }
          const sorted = [...entries.values()].sort((a,b) => a.name.localeCompare(b.name));
          const page = sorted.slice(args.offset, args.offset + 200);
          const end = args.offset + page.length;
          return { entries: page, total: sorted.length, nextOffset: end < sorted.length ? end : null };
        }
        if (command === 'read_project_file') {
          if (!(args.name in files)) throw new Error('File not found');
          return files[args.name];
        }
        if (command === 'write_project_files') {
          if (args.files.every(file => file.expectedContent === null) && args.files.some(file => file.name === 'README.md')) {
            for (const file of args.files) files[file.name] = file.content;
            return;
          }
          for (const file of args.files) {
            if (file.expectedContent !== (files[file.name] ?? null)) throw new Error('파일 내용이 변경되었습니다. 다시 열어 주세요.');
          }
          for (const file of args.files) files[file.name] = file.content;
          return;
        }
        throw new Error(`Unexpected project command: ${command}`);
      };
      const projectCommands = new Set(['restore_chat_export_folder', 'create_chat_export_folder', 'plugin:clipboard-manager|write_text', 'restore_project', 'forget_project', 'create_project_directory', 'select_project', 'create_project_folder', 'list_project_files', 'list_project_directory', 'read_project_file', 'write_project_files', 'mcp_client_action']);
      window.fetch = async (input, options) => {
        const url = new URL(String(input), location.href);
        const command = decodeURIComponent(url.pathname.slice(1));
        if (url.hostname !== 'ipc.localhost' || !projectCommands.has(command)) return originalFetch(input, options);
        try {
          const result = await projectInvoke(command, JSON.parse(options.body || '{}'));
          return new Response(JSON.stringify(result ?? null), { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } });
        } catch (error) {
          return new Response(JSON.stringify(String(error)), { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'error' } });
        }
      };
    });
    await page.locator('.project-workspace summary').click();
    await page.getByRole('button', { name: '폴더 선택', exact: true }).click();
    await page.getByRole('textbox', { name: '새 프로젝트 폴더 이름', exact: true }).fill('my-app');
    await page.getByRole('button', { name: '새 폴더 만들고 선택', exact: true }).click();
    await page.getByText('새 프로젝트 폴더를 만들고 선택했습니다.', { exact: true }).waitFor();
    await page.getByRole('button', { name: '새 파일', exact: true }).click();
    await page.getByRole('textbox', { name: '프로젝트 파일 경로', exact: true }).fill('src/main.py');
    await page.getByRole('textbox', { name: '프로젝트 파일 내용', exact: true }).fill('print("새 앱")');
    await page.getByRole('button', { name: /^파일 저장/ }).click();
    await page.getByText('src/main.py 저장 완료', { exact: true }).waitFor();
    await page.getByRole('button', { name: '편집 닫기', exact: true }).click();
    await page.getByRole('combobox', { name: '프로젝트 파일', exact: true }).selectOption('src/main.py');
    await page.getByRole('textbox', { name: '프로젝트 파일 내용', exact: true }).fill('print("수정됨")');
    await page.getByRole('button', { name: /^파일 저장/ }).click();
    await page.getByText('src/main.py 저장 완료', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__projectTestFiles['src/main.py']), 'print("수정됨")');
    await page.evaluate(() => { window.__projectTestFiles['src/main.py'] = 'external change'; });
    await page.getByRole('textbox', { name: '프로젝트 파일 내용', exact: true }).fill('stale editor');
    await page.getByRole('button', { name: /^파일 저장/ }).click();
    await page.getByText('Error: 파일 내용이 변경되었습니다. 다시 열어 주세요.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__projectTestFiles['src/main.py']), 'external change');
    page.on('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: '편집 닫기', exact: true }).click();
    await page.getByRole('button', { name: 'Chat 새 폴더에 저장 (2)', exact: true }).click();
    const exportPanel = page.getByRole('group', { name: '새 폴더 저장 설정', exact: true });
    await exportPanel.getByRole('textbox', { name: '새 폴더 이름', exact: true }).fill('generated');
    await exportPanel.getByRole('button', { name: '폴더 생성·저장 허용', exact: true }).click();
    await page.getByText('C:/test-exports/generated에 2개 파일을 저장했습니다.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__projectTestFiles['README.md']), '# 사용법\n테스트');
    assert.equal(await page.evaluate(() => window.__projectTestFiles['src/main.py']), 'print("안녕")\n');
    await page.evaluate(() => {
      window.__projectTestFiles['.hidden.txt'] = 'fixture';
      window.__projectTestFiles['node_modules/dependency.txt'] = 'fixture';
      window.__projectTestFiles['image.bin'] = '\u0000binary';
      for (let index=0; index<1105; index++) window.__projectTestFiles[`large/item-${String(index).padStart(4,'0')}.txt`] = '';
    });
    await page.getByRole('button', { name: '코드 작업실 열기', exact: true }).click();
    const workbench = page.getByRole('region', { name: '코드 작업실', exact: true });
    await workbench.waitFor();
    await workbench.locator('.code-workspace__file[title=".hidden.txt"]').waitFor();
    await workbench.locator('.code-workspace__file[title="image.bin"]').waitFor();
    await workbench.locator('.code-workspace__file[title=".hidden.txt"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '파일 위치 경로 복사', exact: true }).click();
    await require('@playwright/test').expect.poll(() => page.evaluate(() => window.__copiedPath)).toBe('C:/test-projects/my-app/.hidden.txt');
    await workbench.locator('summary[title="node_modules"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: '파일 위치 경로 복사', exact: true }).click();
    await require('@playwright/test').expect.poll(() => page.evaluate(() => window.__copiedPath)).toBe('C:/test-projects/my-app/node_modules');
    await workbench.locator('summary[title="node_modules"]').click();
    await workbench.locator('.code-workspace__file[title="node_modules/dependency.txt"]').waitFor();
    await workbench.locator('summary[title="large"]').click();
    const large = workbench.locator('[data-directory="large"]');
    await require('@playwright/test').expect(large.locator('.code-workspace__file')).toHaveCount(200);
    while (await large.getByRole('button', { name: /^더 보기/ }).count()) {
      const before = await large.locator('.code-workspace__file').count();
      await large.getByRole('button', { name: /^더 보기/ }).click();
      await require('@playwright/test').expect.poll(() => large.locator('.code-workspace__file').count()).toBeGreaterThan(before);
    }
    assert.equal(await large.locator('.code-workspace__file').count(), 1105);
    await workbench.locator('summary[title="large"]').click();
    await page.locator('.composer__input').fill('채팅을 계속할 수 있습니다.');
    await page.locator('.composer__input').fill('');
    await workbench.getByRole('textbox', { name: '새 프로젝트 하위 폴더', exact: true }).fill('empty');
    await workbench.getByRole('button', { name: '새 폴더 만들기', exact: true }).click();
    await workbench.locator('summary[title="empty"]').waitFor();
    await workbench.locator('summary[title="src"]').click();
    await workbench.locator('.code-workspace__file[title="src/main.py"]').click();
    await workbench.getByRole('button', { name: '편집', exact: true }).click();
    await workbench.getByRole('textbox', { name: '코드 파일 내용', exact: true }).fill('print("작업실 수정")');
    await workbench.getByRole('button', { name: '파일 저장 (Ctrl+S)', exact: true }).click();
    await workbench.getByText('src/main.py 저장 완료', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__projectTestFiles['src/main.py']), 'print("작업실 수정")');
    await page.evaluate(() => { window.__projectTestFiles['src/main.py'] = 'print("AI 수정")'; window.dispatchEvent(new Event('lemonade:project-files-changed')); });
    await require('@playwright/test').expect(workbench.getByRole('textbox', { name: '코드 파일 내용', exact: true })).toHaveValue('print("AI 수정")');
    await workbench.getByRole('textbox', { name: '코드 파일 내용', exact: true }).fill('print("에이전트 지정 전 저장")');
    await workbench.getByRole('button', { name: 'Chat 수정 파일 지정', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__projectTestFiles['src/main.py']), 'print("에이전트 지정 전 저장")');
    await page.getByRole('group', { name: 'Chat 수정 대상 파일', exact: true }).getByText('Chat 파일 수정 · src/main.py', { exact: true }).waitFor();
    assert.match(await page.locator('.composer__input').inputValue(), /src\/main.py/);
    await page.locator('.composer__input').fill('지정한 파일의 출력 문구를 에이전트 도구 저장 완료로 변경해 주세요.');
    await page.locator('.composer__send').click();
    await page.getByText('지정한 src/main.py 파일을 수정하고 저장했습니다.', { exact: true }).waitFor();
    assert.equal(agentRequests.length, 3, 'Read, edit, and final model turns must execute');
    for (const request of agentRequests) assert.deepEqual(request.tools.map(tool => tool.function.name), ['read_project_file', 'edit_project_file']);
    const readResult = agentRequests[1].messages.find(message => message.role === 'tool' && message.tool_call_id === 'agent-call-1');
    assert.equal(JSON.parse(readResult.content).content, 'print("에이전트 지정 전 저장")');
    const editResult = agentRequests[2].messages.find(message => message.role === 'tool' && message.tool_call_id === 'agent-call-2');
    assert.equal(JSON.parse(editResult.content).status, 'saved');
    assert.equal(await page.evaluate(() => window.__projectTestFiles['src/main.py']), 'print("에이전트 도구 저장 완료")');
    await require('@playwright/test').expect(workbench.getByRole('textbox', { name: '코드 파일 내용', exact: true })).toHaveValue('print("에이전트 도구 저장 완료")');
    await page.getByRole('group', { name: 'Chat 수정 대상 파일', exact: true }).getByRole('button', { name: '지정 해제', exact: true }).click();
    await page.locator('.composer__input').fill('');
    const liveEditor = workbench.getByRole('textbox', { name: '코드 파일 내용', exact: true });
    await liveEditor.fill('사용자가 편집 중인 내용');
    await page.evaluate(() => { window.__projectTestFiles['src/main.py'] = '외부에서 바뀐 내용'; window.dispatchEvent(new Event('lemonade:project-files-changed')); });
    await page.waitForTimeout(2800);
    assert.equal(await liveEditor.inputValue(), '사용자가 편집 중인 내용');
    await workbench.getByRole('button', { name: '파일 저장 (Ctrl+S)', exact: true }).click();
    await workbench.getByText('Error: 파일 내용이 변경되었습니다. 다시 열어 주세요.', { exact: true }).waitFor();
    await workbench.getByRole('button', { name: '다시 읽기', exact: true }).click();
    await require('@playwright/test').expect(liveEditor).toHaveValue('외부에서 바뀐 내용');
    await workbench.locator('input[type=file]').setInputFiles([
      { name: 'index.html', mimeType: 'text/html', buffer: Buffer.from('<html><head><link rel="stylesheet" href="style.css"></head><body><h1>네이티브 HTML</h1><script>document.body.dataset.executed="yes"</script></body></html>') },
      { name: 'style.css', mimeType: 'text/css', buffer: Buffer.from('h1 { color: rgb(12, 34, 56); }') },
    ]);
    await workbench.getByRole('tab', { name: 'index.html', exact: true }).click();
    await workbench.getByRole('button', { name: 'HTML 미리보기', exact: true }).click();
    const htmlPreview = workbench.frameLocator('iframe');
    await htmlPreview.getByRole('heading', { name: '네이티브 HTML', exact: true }).waitFor();
    assert.equal(await htmlPreview.locator('h1').evaluate(node => getComputedStyle(node).color), 'rgb(12, 34, 56)');
    assert.equal(await htmlPreview.locator('script').count(), 0);
    await page.screenshot({ path: path.join(evidence, 'native-code-workspace.png') });
    await workbench.getByRole('button', { name: '코드 작업실 닫기', exact: true }).click();
    await page.screenshot({ path: path.join(evidence, 'native-downloads.png') });
    await page.getByRole('button', { name: '폴더 연결 해제', exact: true }).click();
    await page.getByRole('button', { name: '새 파일', exact: true }).waitFor({ state: 'hidden' });
    await page.evaluate(() => { location.hash = '#/connect/mcp-gateway'; });
    await page.getByRole('button', { name: 'Playwright 브라우저 MCP 설치', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Command', exact: true }).inputValue(), 'npx');
    assert.match(await page.getByRole('textbox', { name: 'Arguments · one per line', exact: true }).inputValue(), /@playwright\/mcp@latest/);
    await page.getByRole('button', { name: '브라우저 스킬 추가', exact: true }).click();
    await page.getByRole('button', { name: '스킬 저장', exact: true }).click();
    const browserSkill = page.getByRole('checkbox', { name: 'browser-workflow', exact: true });
    assert.equal(await browserSkill.isChecked(), true);
    await browserSkill.uncheck();
    assert.equal(await browserSkill.isChecked(), false);
    await page.locator('summary').filter({ hasText: /^MCP JSON 가져오기$/ }).click();
    await page.getByRole('textbox', { name: 'MCP JSON', exact: true }).fill(JSON.stringify({ mcpServers: { demo: { command: 'node', args: ['tool.js'] } } }));
    await page.getByRole('button', { name: 'JSON 확인', exact: true }).click();
    await page.getByRole('button', { name: 'demo 설정 열기', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Command', exact: true }).inputValue(), 'node');
    assert.equal(await page.getByRole('textbox', { name: 'Arguments · one per line', exact: true }).inputValue(), 'tool.js');
    await page.screenshot({ path: path.join(evidence, 'native-extensions.png') });
    console.log('Native UI: restored generated file and individual/answer ZIP/conversation ZIP buttons passed. OS save dialog file write is not automated.');
    console.log('Native project UI (mocked picker/host): select/create folder, nested file creation, open/edit/save, external-change conflict, generated files folder save and disconnect passed. Real filesystem behavior is covered by Rust project tests.');
    console.log('Native file agent: structured model read/edit calls executed through the host bridge, only designated-file tools offered, saved result and editor refresh verified. Model and filesystem are isolated test fixtures.');
    console.log('Native code/extension UI: explorer editing, sandbox HTML/CSS, Playwright install preset, MCP JSON import and browser skill save/toggle passed. No external package was installed by this UI test.');
  } finally {
    if (browser) await browser.close();
    child.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
