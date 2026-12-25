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
      localStorage.removeItem('lemonade:installed_skills');
      location.hash = '#/chat';
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^다운로드 검증,/ }).click();
    await page.getByRole('button', { name: 'README.md 다운로드', exact: true }).waitFor();
    await page.getByRole('button', { name: 'src/main.py 다운로드', exact: true }).waitFor();
    await page.getByRole('button', { name: '코드·파일 ZIP 다운로드 (2)', exact: true }).waitFor();
    await page.getByRole('button', { name: '대화·개발 코드 ZIP 다운로드', exact: true }).waitFor();
    await page.getByRole('button', { name: '프로젝트 폴더에 저장 (2)', exact: true }).waitFor();
    await page.evaluate(() => {
      const originalFetch = window.fetch.bind(window);
      const files = {};
      const directories = [];
      window.__projectTestFiles = files;
      const projectInvoke = async (command, args) => {
        if (command === 'restore_project') return null;
        if (command === 'forget_project') return null;
        if (command === 'create_project_directory') { directories.push(args.name); return null; }
        if (command === 'mcp_client_action' && args.action === 'list') return [];
        if (command === 'select_project') return { id: 'test-parent', path: 'C:/test-projects' };
        if (command === 'create_project_folder') {
          if (args.name !== 'my-app') throw new Error('Unexpected folder name');
          return { id: 'test-app', path: 'C:/test-projects/my-app' };
        }
        if (command === 'list_project_files') return { files: Object.keys(files), directories, truncated: false };
        if (command === 'read_project_file') {
          if (!(args.name in files)) throw new Error('File not found');
          return files[args.name];
        }
        if (command === 'write_project_files') {
          for (const file of args.files) {
            if (file.expectedContent !== (files[file.name] ?? null)) throw new Error('파일 내용이 변경되었습니다. 다시 열어 주세요.');
          }
          for (const file of args.files) files[file.name] = file.content;
          return;
        }
        throw new Error(`Unexpected project command: ${command}`);
      };
      const projectCommands = new Set(['restore_project', 'forget_project', 'create_project_directory', 'select_project', 'create_project_folder', 'list_project_files', 'read_project_file', 'write_project_files', 'mcp_client_action']);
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
    await page.getByRole('button', { name: '프로젝트 폴더에 저장 (2)', exact: true }).click();
    await page.getByText('C:/test-projects/my-app에 2개 파일을 저장했습니다.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__projectTestFiles['README.md']), '# 사용법\n테스트');
    assert.equal(await page.evaluate(() => window.__projectTestFiles['src/main.py']), 'print("안녕")\n');
    await page.getByRole('button', { name: '코드 작업실 열기', exact: true }).click();
    const workbench = page.getByRole('region', { name: '코드 작업실', exact: true });
    await workbench.waitFor();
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
    await workbench.getByRole('button', { name: 'AI에 수정 요청', exact: true }).click();
    assert.match(await page.locator('.composer__input').inputValue(), /src\/main.py/);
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
    console.log('Native code/extension UI: explorer editing, sandbox HTML/CSS, Playwright install preset, MCP JSON import and browser skill save/toggle passed. No external package was installed by this UI test.');
  } finally {
    if (browser) await browser.close();
    child.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
