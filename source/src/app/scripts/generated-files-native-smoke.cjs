const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../../..');
const evidence = path.join(root, '.test-work', 'generated-files');
fs.mkdirSync(evidence, { recursive: true });
const fixture = {
  id: 'generated-files-test', title: '다운로드 검증', updatedAt: 1000, model: null,
  messages: [{ role: 'user', content: '프로그램을 만들어 주세요' }, {
    role: 'assistant', content: '```python filename=src/main.py\nprint("안녕")\n```',
    toolCalls: [{ name: 'create_download', args: '', result: 'ready', status: 'done', generatedFiles: [{ name: 'README.md', content: '# 사용법\n테스트' }] }],
  }],
};

(async () => {
  const profile = path.join(evidence, 'profile');
  const executable = path.join(root, 'payload/app/lemonade-app.exe');
  const child = spawn(executable, [], { windowsHide: true, stdio: 'ignore', env: {
    ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9228 --enable-automation',
  } });
  let browser;
  try {
    for (let attempt = 0; attempt < 60; attempt++) {
      try { browser = await chromium.connectOverCDP('http://127.0.0.1:9228'); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(browser, 'Native test WebView2 did not start');
    const session = await browser.newBrowserCDPSession();
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(args.some(arg => arg.toLowerCase().includes(profile.toLowerCase())), 'Expected isolated profile');
    const page = browser.contexts()[0].pages()[0];
    await page.waitForURL(/tauri\.localhost/);
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.evaluate(fixture => {
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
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
      window.__projectTestFiles = files;
      const projectInvoke = async (command, args) => {
        if (command === 'select_project') return { id: 'test-parent', path: 'C:/test-projects' };
        if (command === 'create_project_folder') {
          if (args.name !== 'my-app') throw new Error('Unexpected folder name');
          return { id: 'test-app', path: 'C:/test-projects/my-app' };
        }
        if (command === 'list_project_files') return { files: Object.keys(files), truncated: false };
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
      const projectCommands = new Set(['select_project', 'create_project_folder', 'list_project_files', 'read_project_file', 'write_project_files']);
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
    await page.screenshot({ path: path.join(evidence, 'native-downloads.png') });
    await page.getByRole('button', { name: '폴더 연결 해제', exact: true }).click();
    await page.getByRole('button', { name: '새 파일', exact: true }).waitFor({ state: 'hidden' });
    console.log('Native UI: restored generated file and individual/answer ZIP/conversation ZIP buttons passed. OS save dialog file write is not automated.');
    console.log('Native project UI (mocked picker/host): select/create folder, nested file creation, open/edit/save, external-change conflict, generated files folder save and disconnect passed. Real filesystem behavior is covered by Rust project tests.');
  } finally {
    if (browser) await browser.close();
    child.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
