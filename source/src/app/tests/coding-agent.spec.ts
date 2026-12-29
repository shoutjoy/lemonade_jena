import { expect, test, type Page } from '@playwright/test';

const model = 'Qwen3.5-4B-GGUF';

test('Agent shows folder scope and command permission without opening settings, and explains blocked shortcuts', async ({ page }, testInfo) => {
  await nativeProject(page, { 'app.js': 'hello' });
  await mockModel(page);
  await page.setViewportSize({ width: 1510, height: 850 });
  await page.addInitScript(() => { localStorage.setItem('jena_agent_task_dock', 'right'); localStorage.setItem('lemonade_theme', 'dark'); });
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  const scope = agent.getByRole('region', { name: '실행 범위와 명령 설정' });
  await expect(scope).toContainText('폴더 전체 작업');
  await expect(scope).toContainText('C:\\Agent Test Project');
  await expect(scope.getByRole('checkbox', { name: /명령 실행 허용/ })).toBeVisible();
  await scope.getByRole('button', { name: '실행 범위와 명령 설정 접기', exact: true }).click();
  await expect(scope.getByRole('button', { name: '실행 범위와 명령 설정 펼치기', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(scope.getByRole('checkbox', { name: /명령 실행 허용/ })).toBeHidden();
  await expect(scope.getByText('폴더 전체 작업', { exact: true })).toBeVisible();
  await expect(scope.getByLabel('권한 승인 방식', { exact: true })).toBeVisible();
  await page.reload();
  await expect(scope.getByRole('checkbox', { name: /명령 실행 허용/ })).toBeHidden();
  await scope.getByRole('button', { name: '실행 범위와 명령 설정 펼치기', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(scope.getByRole('checkbox', { name: /명령 실행 허용/ })).toBeVisible();
  await page.keyboard.press('Control+Enter');
  await expect(agent.locator('.coding-agent__composer .coding-agent__notice-text').filter({ hasText: '작업 명령을 입력' })).toContainText('작업 명령을 입력');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lemonade:agent-file-target', { detail: { name: 'app.js', projectId: 'test-project' } })));
  await expect(scope).toContainText('지정 파일만 수정');
  await expect(scope.getByRole('checkbox', { name: /명령 실행 허용/ })).toBeDisabled();
  await scope.getByRole('button', { name: '폴더 전체로 전환' }).click();
  await expect(scope.getByRole('checkbox', { name: /명령 실행 허용/ })).toBeEnabled();
  await page.screenshot({ path: testInfo.outputPath('agent-scope-folder.png') });
  await page.getByRole('button', { name: 'Agent 작업 폴더 연결 해제', exact: true }).click();
  await page.getByLabel('작업 명령', { exact: true }).fill('폴더 파일을 확인해 줘');
  await page.keyboard.press('Control+Enter');
  await expect(agent.locator('.coding-agent__composer .coding-agent__notice-text').filter({ hasText: 'Agent 작업 폴더를 연결' })).toContainText('Agent 작업 폴더를 연결');
});

test('editor persists granular undo, confirmed baseline and recovery across reload', async ({ page }) => {
  await nativeProject(page, { 'app.js': 'one\ntwo\nthree' });
  await mockModel(page);
  const openFile = async () => {
    await page.goto('/#/agent');
    await expect(page.locator('#code-workspace-panel-agent')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { projectFile: 'app.js' } })));
    await expect(page.getByLabel('코드 파일 내용', { exact: true })).toBeEnabled();
  };
  await openFile();
  const workspace = page.locator('#code-workspace-panel-agent');
  const editor = page.getByLabel('코드 파일 내용', { exact: true });
  await editor.focus();
  await editor.press('Control+End');
  await editor.pressSequentially('xy');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('one\ntwo\nthreex');
  await editor.press('Control+Shift+z');
  await expect(editor).toHaveValue('one\ntwo\nthreexy');
  await editor.fill('ONE\ntwo\nthree');
  await editor.fill('ONE\ntwo\nTHREE');
  await expect(workspace.locator('.code-workspace__change-marks i')).toHaveCount(2);
  await editor.press('Control+z');
  await expect(editor).toHaveValue('ONE\ntwo\nthree');
  await editor.press('Control+y');
  await expect(editor).toHaveValue('ONE\ntwo\nTHREE');
  await editor.press('Control+s');
  await expect(workspace.locator('[role="status"]')).toContainText('저장 완료');
  await expect(workspace.locator('.code-workspace__change-marks i')).toHaveCount(2);
  await workspace.getByRole('button', { name: '변경 확정', exact: true }).click();
  await expect(workspace.locator('.code-workspace__change-marks i')).toHaveCount(0);
  await editor.fill('draft');
  // Wait for the IndexedDB transaction, then reopen the same project with its disk contents.
  await expect.poll(() => page.evaluate(() => new Promise<string>(resolve => {
    const request = indexedDB.open('lemonade-editor-history', 1);
    request.onsuccess = () => {
      const database = request.result;
      const read = database.transaction('files').objectStore('files').getAll();
      read.onsuccess = () => { resolve(read.result.find((file: any) => file.key.startsWith('project:'))?.content); database.close(); };
    };
  }))).toBe('draft');
  page.on('dialog', dialog => dialog.accept());
  await page.reload();
  await openFile();
  await expect(editor).toHaveValue('one\ntwo\nthree');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('draft');
  await workspace.getByRole('button', { name: '편집 이력 · 복구', exact: true }).click();
  await workspace.getByRole('button', { name: '확정본 복구', exact: true }).click();
  await expect(editor).toHaveValue('ONE\ntwo\nTHREE');
  await workspace.getByRole('button', { name: '최초 원본 복구', exact: true }).click();
  await expect(editor).toHaveValue('one\ntwo\nthree');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('ONE\ntwo\nTHREE');
});

test('Agent, Plan and code analysis select providers and their models', async ({ page }) => {
  await mockModel(page);
  await page.addInitScript(() => {
    const profile = { id: 'custom-test', name: '테스트 연결', provider: 'custom', baseUrl: 'http://localhost:9876/v1', model: 'cloud-saved', contextTokens: 32768, maxOutputTokens: 4096, temperature: 0.2, timeoutSeconds: 30 };
    localStorage.setItem('jena_cloud_ai_settings_v1', JSON.stringify({ profiles: [profile], roles: { chat: 'local', plan: 'local', agent: 'local' } }));
  });
  await page.route('http://localhost:9876/v1/models', route => route.fulfill({ json: { data: [{ id: 'cloud-new' }] } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await page.locator('button[aria-controls="coding-agent-model-panel"]').click();
  const provider = page.locator('#coding-agent-model-provider');
  const models = page.locator('#coding-agent-model');
  await expect(provider).toHaveValue('local');
  await provider.selectOption('custom');
  await expect(models).toHaveValue('cloud-saved');
  await expect(models.locator('option[value="cloud-new"]')).toHaveCount(1);
  await models.selectOption('cloud-new');
  await expect(page.locator('.coding-agent__connection')).toContainText('cloud-new');
  await page.getByRole('checkbox', { name: 'plan', exact: true }).click();
  await expect(provider).toHaveValue('local');
  await provider.selectOption('custom');
  await page.getByRole('button', { name: '코드 분석', exact: true }).click();
  await expect(provider).toHaveValue('custom');
  await expect(models).toHaveValue('cloud-new');
  await provider.selectOption('local');
  await expect(models).toHaveValue(model);
  await page.getByRole('checkbox', { name: 'agent', exact: true }).click();
  await expect(provider).toHaveValue('custom');
  const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('jena_cloud_ai_settings_v1')!));
  expect(settings.roles).toEqual({ chat: 'local', plan: 'local', agent: 'custom-test' });
  expect(settings.profiles[0].model).toBe('cloud-new');
});

async function mockModel(page: Page) {
  await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: {
    status: 'ok', version: 'test', model_loaded: model,
    all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', device: 'cpu', recipe_options: { ctx_size: 8192 } }],
  } }));
  await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [
    { id: model, labels: ['chat', 'tool-calling'], downloaded: true, recipe: 'llamacpp' },
    { id: 'Mock-Image', labels: ['image'], downloaded: true },
  ] } }));
}

test('Agent folder picker stays enabled during work and submitted jobs keep their original folder', async ({ page }) => {
  await nativeProject(page, { 'doc2pdf.py': 'print(42)', 'requirements.txt': 'pypandoc' });
  await mockModel(page);
  await page.addInitScript(() => {
    const host = window as any;
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.__folderPicks = 0;
    host.__writeProjects = [];
    host.__openedProjectFolders = [];
    host.__TAURI_INTERNALS__.invoke = async (name: string, args: any = {}) => {
      if (name === 'open_project_folder') { host.__openedProjectFolders.push(args.id); return; }
      if (name === 'select_project') {
        host.__folderPicks++;
        return new Promise(resolve => { host.__chooseFolder = resolve; });
      }
      if (name === 'write_project_files') host.__writeProjects.push(args.id);
      return invoke(name, args);
    };
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started = false;
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const task = body.messages[1].content;
    const results = body.messages.filter((item: any) => item.role === 'tool');
    const probe = body.tools.some((item: any) => item.function.name === 'agent_capability_check');
    const call = (name: string, args: unknown) => ({ id: 'folder-test', type: 'function', function: { name, arguments: JSON.stringify(args) } });
    if (!probe && !results.length && task === 'first task') { started = true; await gate; }
    const message = probe ? results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
      : { role: 'assistant', tool_calls: [call('agent_capability_check', { challenge: task })] }
      : results.length ? { role: 'assistant', content: 'saved' }
        : { role: 'assistant', tool_calls: [call('create_project_file', { name: task === 'first task' ? 'first.py' : 'second.py', content: 'print(42)' })] };
    await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  const picker = page.getByRole('button', { name: 'Agent 작업 폴더 열기', exact: true });
  const explorerButton = page.getByRole('button', { name: '탐색기로 열기', exact: true });
  await agent.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
  await page.getByLabel('작업 명령', { exact: true }).fill('first task');
  await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
  await expect.poll(() => started).toBe(true);
  const workspace = page.locator('.code-workspace').filter({ has: page.getByRole('button', { name: 'Agent 작업 폴더 열기', exact: true }) });
  await workspace.locator('.code-workspace__file[title="doc2pdf.py"]').click();
  await expect(workspace.locator('.code-workspace__source code')).toHaveText('print(42)');
  await workspace.locator('.code-workspace__file[title="requirements.txt"]').click();
  await expect(workspace.locator('.code-workspace__source code')).toHaveText('pypandoc');
  await expect(workspace.getByRole('button', { name: '편집', exact: true })).toBeDisabled();
  await expect(workspace.getByRole('button', { name: '파일 저장 (Ctrl+S)', exact: true })).toBeDisabled();
  await expect(workspace.getByRole('button', { name: '내 파일 열기', exact: true })).toBeEnabled();
  await workspace.press('Control+o');
  await workspace.locator('input[type=file]').setInputFiles({ name: 'local.txt', mimeType: 'text/plain', buffer: Buffer.from('local file while running') });
  await expect(workspace.locator('.code-workspace__source code')).toHaveText('local file while running');
  await expect(agent.getByRole('button', { name: '중지', exact: true })).toBeEnabled();
  await expect(picker).toBeEnabled();
  await expect(explorerButton).toBeEnabled();
  await explorerButton.click();
  expect(await page.evaluate(() => (window as any).__openedProjectFolders)).toEqual(['test-project']);
  await picker.click();
  await expect(picker).toBeEnabled();
  await picker.click();
  expect(await page.evaluate(() => (window as any).__folderPicks)).toBe(1);
  await page.evaluate(() => (window as any).__chooseFolder({ id: 'next-project', path: 'C:\\Next Project' }));
  await expect(agent.getByRole('region', { name: '실행 범위와 명령 설정' })).toContainText('Next Project');
  await explorerButton.click();
  expect(await page.evaluate(() => (window as any).__openedProjectFolders)).toEqual(['test-project', 'next-project']);
  await picker.click();
  await page.evaluate(() => (window as any).__chooseFolder(null));
  await expect(picker).toBeEnabled();
  release();
  await expect(agent.locator('.coding-agent__submitted-task--done')).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).__writeProjects)).toEqual(['test-project']);
  await page.getByLabel('작업 명령', { exact: true }).fill('second task');
  await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
  await expect(agent.locator('.coding-agent__submitted-task--done')).toHaveCount(2);
  expect(await page.evaluate(() => (window as any).__writeProjects)).toEqual(['test-project', 'next-project']);
  await page.getByRole('button', { name: 'Agent 작업 폴더 연결 해제', exact: true }).click();
  await expect(explorerButton).toBeDisabled();
});

async function nativeProject(page: Page, initialFiles: Record<string, string> = {}) {
  await page.addInitScript((initialFiles) => {
    const host = window as unknown as Record<string, any>;
    const files: Record<string, string> = { ...initialFiles };
    host.__agentExecutedCommands = [];
    host.__agentWrittenFiles = files;
    host.__terminalCalls = [];
    const callbacks = new Map<number, (value: any) => void>();
    let callbackId = 0;
    host.__TAURI_INTERNALS__ = {
      transformCallback: (callback: (value: any) => void) => { callbacks.set(++callbackId, callback); return callbackId; },
      unregisterCallback: (id: number) => callbacks.delete(id),
      invoke: async (command: string, args: Record<string, any> = {}) => {
        if (command.endsWith('_terminal')) {
          host.__terminalCalls.push({ command, ...args });
          if (command === 'open_terminal') {
            callbacks.get(args.output.id)?.({ index: 0, message: { kind: 'data', bytes: [...new TextEncoder().encode('PS ready> ')] } });
            return args.projectId ? 'C:\\Agent Test Project' : 'C:\\Users\\Test';
          }
          return;
        }
        if (command === 'load_cloud_ai_settings') return { path: 'C:\\Test\\cloud-ai.json', data: null };
        if (command === 'save_cloud_ai_settings') return;
        if (command === 'restore_project' || command === 'select_project') return args.scope === 'chat' ? null : { id: 'test-project', path: 'C:\\Agent Test Project' };
        if (command === 'list_project_files') return { files: Object.keys(files), directories: [], truncated: false };
        if (command === 'list_project_directory') {
          const directory = args.name || '';
          const prefix = directory ? directory + '/' : '';
          const entries = new Map<string, { name: string; path: string; kind: string }>();
          for (const path of Object.keys(files)) {
            if (!path.startsWith(prefix)) continue;
            const rest = path.slice(prefix.length);
            const name = rest.split('/')[0];
            entries.set(name, { name, path: prefix + name, kind: rest.includes('/') ? 'directory' : 'file' });
          }
          return { entries: [...entries.values()], total: entries.size, nextOffset: null };
        }
        if (command === 'read_project_file') return files[args.name];
        if (command === 'write_project_files') { for (const file of args.files) files[file.name] = file.content; return; }
        if (command === 'run_project_command') { host.__agentExecutedCommands.push(args.command); return { stdout: 'test passed', stderr: '', exitCode: 0, timedOut: false }; }
        if (command === 'cancel_project_command') return;
        return null;
      },
    };
    host.api = {
      isWebApp: false,
      getSettings: async () => ({}), saveSettings: async () => ({}), getPlatform: async () => 'win32',
      getServerBaseUrl: async () => 'http://localhost:8000/api/v1', getServerAPIKey: async () => '',
      getServerPort: async () => 8000, discoverServerPort: async () => 8000,
      getLocalMarketplaceUrl: async () => null, signalReady: () => {},
      onNavigate: () => () => {}, onMaximizeChange: () => () => {}, onSettingsUpdated: () => () => {},
      onConnectionSettingsUpdated: () => () => {}, onServerPortUpdated: () => () => {},
    };
    localStorage.setItem('lemonade:mcp_enabled', 'false');
    localStorage.setItem('lemonade_theme', 'light');
  }, initialFiles);
}

test('Agent terminal toggles without losing its session and opens project or home shells', async ({ page }) => {
  await nativeProject(page);
  await mockModel(page);
  await page.goto('/#/agent');
  await expect(page.locator('.code-workspace__root > summary')).toContainText('Agent Test Project');
  const panel = page.getByRole('region', { name: 'Agent 터미널', exact: true });
  await page.keyboard.press('Control+Backquote');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('PS ready>');
  await expect.poll(() => page.evaluate(() => (window as any).__terminalCalls.filter((call: any) => call.command === 'open_terminal'))).toMatchObject([{ projectId: 'test-project' }]);
  const input = panel.locator('.xterm-helper-textarea').first();
  await input.focus();
  await page.keyboard.type('pwd');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+l');
  await expect.poll(() => page.evaluate(() => (window as any).__terminalCalls.filter((call: any) => call.command === 'write_terminal').map((call: any) => call.data).join(''))).toBe('pwd\r\x03\x0c');
  await page.keyboard.press('Control+Backquote');
  await expect(panel).toBeHidden();
  await page.keyboard.press('Control+Backquote');
  await expect(panel).toBeVisible();
  expect(await page.evaluate(() => (window as any).__terminalCalls.filter((call: any) => call.command === 'open_terminal').length)).toBe(1);
  await page.getByRole('button', { name: '새 터미널', exact: true }).click();
  await expect(panel).toContainText('C:\\Users\\Test');
  await expect.poll(() => page.evaluate(() => (window as any).__terminalCalls.filter((call: any) => call.command === 'open_terminal').map((call: any) => call.projectId))).toEqual(['test-project', null]);
  await page.getByRole('button', { name: '프로젝트 폴더 터미널', exact: true }).click();
  await expect(panel.getByRole('tab')).toHaveCount(3);
  await panel.getByRole('button', { name: '터미널 종료', exact: true }).click();
  await expect(panel.getByRole('tab')).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => (window as any).__terminalCalls.filter((call: any) => call.command === 'close_terminal').length)).toBeGreaterThan(0);
  await page.setViewportSize({ width: 600, height: 900 });
  const shell = (await panel.boundingBox())!;
  const composer = (await page.getByRole('region', { name: 'Agent 작업', exact: true }).boundingBox())!;
  expect(shell.y + shell.height).toBeLessThanOrEqual(composer.y + 2);
  expect((await panel.locator('.agent-terminal__session:not([hidden]) .agent-terminal__screen').boundingBox())!.height).toBeGreaterThan(40);
});

test('Agent terminal starts at home without a project and reports launch failures', async ({ page }) => {
  await nativeProject(page);
  await mockModel(page);
  await page.addInitScript(() => {
    const host = window as any;
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = async (command: string, args: any) => {
      if (command === 'restore_project') return null;
      if (command === 'open_terminal' && host.__terminalFail) throw new Error('셸 시작 실패');
      return invoke(command, args);
    };
  });
  await page.goto('/#/agent');
  await expect(page.getByRole('button', { name: '프로젝트 폴더 터미널', exact: true })).toBeDisabled();
  await page.keyboard.press('Control+Backquote');
  const panel = page.getByRole('region', { name: 'Agent 터미널', exact: true });
  await expect(panel).toContainText('C:\\Users\\Test');
  await expect.poll(() => page.evaluate(() => (window as any).__terminalCalls.find((call: any) => call.command === 'open_terminal')?.projectId)).toBeNull();
  await page.evaluate(() => { (window as any).__terminalFail = true; });
  await page.getByRole('button', { name: '새 터미널', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('셸 시작 실패');
  await panel.getByRole('button', { name: '터미널 종료', exact: true }).click();
  await expect(panel).toContainText('PS ready>');
});

test('editor moves lines and selections, duplicates text, undoes and preserves CRLF on save', async ({ page }) => {
  await nativeProject(page, { 'app.js': 'one\r\ntwo\r\nthree\r\nfour' });
  await mockModel(page);
  await page.goto('/#/agent');
  await expect(page.locator('.code-workspace__root > summary')).toContainText('Agent Test Project');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { projectFile: 'app.js' } })));
  const editor = page.getByLabel('코드 파일 내용', { exact: true });
  await expect(editor).toHaveValue('one\ntwo\nthree\nfour');
  const select = async (start: number, end = start) => {
    await editor.focus();
    await editor.evaluate((element: HTMLTextAreaElement, range) => element.setSelectionRange(range[0], range[1]), [start, end]);
  };
  await select(5);
  await editor.press('Alt+ArrowUp');
  await expect(editor).toHaveValue('two\none\nthree\nfour');
  expect(await editor.evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe(1);
  await editor.press('Alt+ArrowUp');
  await expect(editor).toHaveValue('two\none\nthree\nfour');
  await editor.press('Alt+ArrowDown');
  await expect(editor).toHaveValue('one\ntwo\nthree\nfour');
  await select(4, 14);
  await editor.press('Alt+ArrowUp');
  await expect(editor).toHaveValue('two\nthree\none\nfour');
  expect(await editor.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd])).toEqual([0, 10]);
  await editor.press('Alt+ArrowDown');
  await expect(editor).toHaveValue('one\ntwo\nthree\nfour');
  await select(5);
  await editor.press('Shift+Alt+ArrowDown');
  await expect(editor).toHaveValue('one\ntwo\ntwo\nthree\nfour');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('one\ntwo\nthree\nfour');
  await select(4, 7);
  await editor.press('Shift+Alt+ArrowDown');
  await expect(editor).toHaveValue('one\ntwotwo\nthree\nfour');
  expect(await editor.evaluate((element: HTMLTextAreaElement) => element.value.slice(element.selectionStart, element.selectionEnd))).toBe('two');
  await editor.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).__agentWrittenFiles['app.js'])).toBe('one\r\ntwotwo\r\nthree\r\nfour');
});

test('editor Ctrl+F and Ctrl+H navigate literal matches and replace safely', async ({ page }) => {
  await nativeProject(page, { 'app.js': 'foo Foo foo\n[foo] end' });
  await mockModel(page);
  await page.goto('/#/agent');
  await expect(page.locator('.code-workspace__root > summary')).toContainText('Agent Test Project');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { projectFile: 'app.js' } })));
  const editor = page.getByLabel('코드 파일 내용', { exact: true });
  await editor.focus();
  await editor.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 3));
  await editor.press('Control+f');
  const find = page.getByRole('search', { name: '현재 파일 찾기 및 바꾸기' });
  const query = find.getByLabel('찾을 내용', { exact: true });
  await expect(query).toBeFocused();
  await expect(query).toHaveValue('foo');
  await expect(find.locator('output')).toContainText('4개');
  await query.press('Enter');
  expect(await editor.evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe(4);
  await query.press('Shift+Enter');
  expect(await editor.evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe(0);
  await query.press('Shift+Enter');
  expect(await editor.evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe(13);
  await find.getByLabel('대소문자 구분').check();
  await expect(find.locator('output')).toContainText('3개');
  await query.fill('[foo]');
  await expect(find.locator('output')).toContainText('1개');
  await query.press('Control+h');
  await expect(query).toHaveValue('foo');
  await find.getByLabel('찾을 내용', { exact: true }).fill('[foo]');
  await find.getByLabel('바꿀 내용', { exact: true }).fill('$&');
  await find.getByRole('button', { name: '바꾸기', exact: true }).click();
  await expect(editor).toHaveValue('foo Foo foo\n$& end');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('foo Foo foo\n[foo] end');
  await query.fill('foo');
  await find.getByLabel('대소문자 구분').uncheck();
  await find.getByLabel('바꿀 내용', { exact: true }).fill('한글');
  await find.getByRole('button', { name: '모두 바꾸기', exact: true }).click();
  await expect(editor).toHaveValue('한글 한글 한글\n[한글] end');
  await query.fill('missing');
  await expect(find.locator('output')).toHaveText('결과 없음');
  await query.press('Escape');
  await expect(find).toHaveCount(0);
  await expect(editor).toBeFocused();
});

test('Agent navigation explains browser limitation and requires a native project', async ({ page }) => {
  await mockModel(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(page).toHaveURL(/#\/agent$/);
  await expect(page.getByRole('heading', { name: '코딩 에이전트', exact: true })).toHaveCount(0);
  await expect(page.locator('.coding-agent__target')).toBeHidden();
  await expect(page.locator('.coding-agent__connection')).toBeHidden();
  await expect(page.locator('#coding-agent-task')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Lemonade 데스크톱 앱');
  await page.locator('button[aria-controls="coding-agent-task-panel"]').click();
  await expect(page.getByRole('button', { name: '작업 실행', exact: true })).toBeDisabled();
});

test('Agent restricts the designated file and provides read-only review and quick tasks', async ({ page }) => {
  await nativeProject(page, { 'app.js': 'old', 'other.js': 'keep' });
  await mockModel(page);
  const toolNames: string[][] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const toolResult = body.messages.filter((message: any) => message.role === 'tool');
    const call = (name: string, args: unknown) => ({ id: 'target-call', type: 'function', function: { name, arguments: JSON.stringify(args) } });
    const probe = body.tools.some((tool: any) => tool.function.name === 'agent_capability_check');
    let message: any;
    if (probe) message = toolResult.length ? { role: 'assistant', content: JSON.parse(toolResult[0].content).receipt }
      : { role: 'assistant', content: '', tool_calls: [call('agent_capability_check', { challenge: body.messages[1].content })] };
    else {
      const names = body.tools.map((tool: any) => tool.function.name);
      toolNames.push(names);
      const review = !names.includes('edit_project_file');
      if (!toolResult.length) message = { role: 'assistant', content: '', tool_calls: [call('read_project_file', { name: 'app.js' })] };
      else if (!review && toolResult.length === 1) message = { role: 'assistant', content: '', tool_calls: [call('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'new' })] };
      else message = { role: 'assistant', content: review ? '읽기 전용 검토 완료' : '지정 파일 수정 완료' };
    }
    await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  await agent.locator('button[aria-controls="coding-agent-model-panel"]').click();
  await agent.locator('button[aria-controls="coding-agent-task-panel"]').click();
  await expect(agent.locator('.coding-agent__results')).not.toHaveAttribute('open', '');
  await agent.locator('.coding-agent__results > summary').click();
  if (!await agent.locator('.coding-agent__settings').evaluate(node => (node as HTMLDetailsElement).open)) await agent.locator('.coding-agent__settings > summary').click();
  const composer = await agent.locator('.coding-agent__composer').boundingBox();
  const panel = await page.locator('.coding-shell--agent').boundingBox();
  expect(Math.abs(composer!.y + composer!.height - panel!.y - panel!.height)).toBeLessThan(2);
  await page.locator('#coding-agent-model').selectOption(model);
  await page.getByLabel('편집할 파일 경로', { exact: true }).fill('app.js');
  await agent.getByRole('button', { name: '파일 지정', exact: true }).click();
  await expect(page.getByLabel('현재 작업 범위')).toContainText('지정 파일 · app.js');
  await expect(agent.getByLabel('명령 실행 허용')).toBeDisabled();
  await agent.locator('.coding-agent__settings > summary').press('Escape');
  await agent.getByRole('button', { name: '오류 수정', exact: true }).click();
  await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
  await expect(agent.locator('.coding-agent__timeline')).toContainText('지정 파일 수정 완료');
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles)).toEqual({ 'app.js': 'new', 'other.js': 'keep' });
  expect(toolNames.every(names => !names.includes('run_project_command') && !names.includes('list_project_files'))).toBe(true);
  await agent.getByRole('button', { name: '코드 분석', exact: true }).click();
  await page.getByLabel('작업 명령', { exact: true }).fill('검토해줘');
  await agent.getByRole('button', { name: '작업 실행', exact: true }).click();
  await expect(agent.locator('.coding-agent__timeline')).toContainText('읽기 전용 검토 완료');
  expect(toolNames.at(-1)).toEqual(['read_project_file']);
  if (!await agent.locator('.coding-agent__settings').evaluate(node => (node as HTMLDetailsElement).open)) await agent.locator('.coding-agent__settings > summary').click();
  await agent.getByRole('button', { name: '대상 해제', exact: true }).click();
  await expect(page.getByLabel('현재 작업 범위')).toContainText('프로젝트 전체');
});

test('editor Ctrl+L routes to Agent, changes only selection, supports undo and Ctrl+S', async ({ page }, testInfo) => {
  const original = 'before\nold\nafter\n';
  await nativeProject(page, { 'app.js': original });
  await mockModel(page);
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const results = body.messages.filter((message: any) => message.role === 'tool');
    const probe = body.tools.some((tool: any) => tool.function.name === 'agent_capability_check');
    const call = (name: string, args: unknown) => ({ id: 'selection-call', type: 'function', function: { name, arguments: JSON.stringify(args) } });
    const message = probe ? (results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
      : { role: 'assistant', content: '', tool_calls: [call('agent_capability_check', { challenge: body.messages[1].content })] })
      : results.length ? { role: 'assistant', content: '선택 편집 완료. Ctrl+S로 저장하세요.' }
        : { role: 'assistant', content: '', tool_calls: [call('replace_selected_text', { replacement: 'new' })] };
    await route.fulfill({ json: { choices: [{ message, finish_reason: 'tool_calls' in message ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  await agent.locator('button[aria-controls="coding-agent-model-panel"]').click();
  await agent.locator('button[aria-controls="coding-agent-task-panel"]').click();
  await expect(agent.locator('.coding-agent__results')).not.toHaveAttribute('open', '');
  await agent.locator('.coding-agent__results > summary').click();
  if (!await agent.locator('.coding-agent__settings').evaluate(node => (node as HTMLDetailsElement).open)) await agent.locator('.coding-agent__settings > summary').click();
  const composer = await agent.locator('.coding-agent__composer').boundingBox();
  const panel = await page.locator('.coding-shell--agent').boundingBox();
  expect(Math.abs(composer!.y + composer!.height - panel!.y - panel!.height)).toBeLessThan(2);
  await page.locator('#coding-agent-model').selectOption(model);
  await expect(page.locator('.code-workspace__root > summary')).toContainText('Agent Test Project');
  await agent.locator('.coding-agent__settings > summary').press('Escape');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { projectFile: 'app.js' } })));
  const editor = page.getByLabel('코드 파일 내용', { exact: true });
  await expect(editor).toHaveValue(original);
  await editor.focus();
  await editor.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(7, 10));
  await editor.press('Control+l');
  await expect(page.getByLabel('현재 작업 범위')).toContainText('선택 영역 · app.js · 2~2줄');
  await expect(page).toHaveURL(/#\/agent$/);
  await expect(page.getByLabel('작업 명령', { exact: true })).toBeFocused();
  await page.getByLabel('작업 명령', { exact: true }).fill('선택한 old를 new로 수정해줘');
  await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
  await expect(agent.locator('.coding-agent__command')).toHaveAttribute('aria-busy', 'false');
  await expect(editor).toHaveValue('before\nnew\nafter\n');
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles['app.js'])).toBe(original);
  await agent.locator('.coding-agent__changes summary').click();
  await agent.getByRole('button', { name: '이 선택 편집 되돌리기', exact: true }).click();
  await expect(editor).toHaveValue(original);
  await page.getByLabel('작업 명령', { exact: true }).fill('선택한 old를 new로 수정해줘');
  await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
  await expect(agent.locator('.coding-agent__command')).toHaveAttribute('aria-busy', 'false');
  await expect(editor).toHaveValue('before\nnew\nafter\n');
  await editor.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).__agentWrittenFiles['app.js'])).toBe('before\nnew\nafter\n');
  if (!await agent.locator('.coding-agent__settings').evaluate(node => (node as HTMLDetailsElement).open)) await agent.locator('.coding-agent__settings > summary').click();
  await agent.getByRole('button', { name: '대상 해제', exact: true }).click();
  await editor.fill('before\nlatest\nafter\n');
  if (!await agent.locator('.coding-agent__settings').evaluate(node => (node as HTMLDetailsElement).open)) await agent.locator('.coding-agent__settings > summary').click();
  await agent.getByRole('button', { name: '현재 파일 지정', exact: true }).click();
  await expect(page.getByLabel('현재 작업 범위')).toContainText('지정 파일 · app.js');
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles['app.js'])).toBe('before\nlatest\nafter\n');
  await page.locator('#code-workspace-panel-agent').getByRole('button', { name: '코드 보기', exact: true }).click();
  await page.locator('.code-workspace__source').focus();
  await page.locator('.code-workspace__source code').evaluate(element => {
    const range = document.createRange(); range.selectNodeContents(element);
    const selected = window.getSelection()!; selected.removeAllRanges(); selected.addRange(range);
  });
  await page.keyboard.press('Control+l');
  await expect(page.getByLabel('현재 작업 범위')).toContainText('선택 영역 · app.js · 1~3줄');
  if (!await agent.locator('.coding-agent__settings').evaluate(node => (node as HTMLDetailsElement).open)) await agent.locator('.coding-agent__settings > summary').click();
  await agent.locator('.coding-agent__selection summary').click();
  await expect(agent.locator('.coding-agent__selection pre')).toContainText('latest');
  await agent.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('agent-selection-controls.png'), fullPage: true });
});

test('native Agent probes tools, changes real project through host, approves commands, and stops pending approval', async ({ page }, testInfo) => {
  await nativeProject(page);
  await mockModel(page);
  const taskTurns = new Map<string, number>();
  const call = (name: string, args: unknown) => ({ id: `tool-${name}`, type: 'function', function: { name, arguments: JSON.stringify(args) } });
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const messages = body.messages as Array<{ role: string; content: string }>;
    const probe = body.tools?.some((tool: any) => tool.function.name === 'agent_capability_check');
    let message: Record<string, unknown>;
    if (probe) {
      const result = messages.find(item => item.role === 'tool');
      message = result ? { role: 'assistant', content: JSON.parse(result.content).receipt } : {
        role: 'assistant', content: null, tool_calls: [call('agent_capability_check', { challenge: messages.find(item => item.role === 'user')!.content })],
      };
    } else {
      const task = messages.find(item => item.role === 'user')!.content;
      const turn = taskTurns.get(task) || 0;
      taskTurns.set(task, turn + 1);
      if (task.includes('중지')) message = { role: 'assistant', content: null, tool_calls: [call('run_project_command', { command: 'Write-Output never-run' })] };
      else if (turn === 0) message = { role: 'assistant', content: '테스트 파일을 만들고 검증하겠습니다.', tool_calls: [call('create_project_file', { name: 'hello.txt', content: 'hello agent\n' })] };
      else if (turn === 1) message = { role: 'assistant', content: null, tool_calls: [call('run_project_command', { command: 'Write-Output test' })] };
      else message = { role: 'assistant', content: 'hello.txt 저장 및 승인한 테스트 명령 성공.' };
    }
    await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
  });

  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  await agent.locator('button[aria-controls="coding-agent-model-panel"]').click();
  await agent.locator('button[aria-controls="coding-agent-task-panel"]').click();
  await expect(agent.locator('.coding-agent__results')).not.toHaveAttribute('open', '');
  await agent.locator('.coding-agent__results > summary').click();
  if (!await agent.locator('.coding-agent__settings').evaluate(node => (node as HTMLDetailsElement).open)) await agent.locator('.coding-agent__settings > summary').click();
  const composer = await agent.locator('.coding-agent__composer').boundingBox();
  const panel = await page.locator('.coding-shell--agent').boundingBox();
  expect(Math.abs(composer!.y + composer!.height - panel!.y - panel!.height)).toBeLessThan(2);
  await expect(agent.getByRole('heading', { name: '코딩 에이전트', exact: true })).toHaveCount(0);
  await agent.locator('.coding-agent__settings > summary').press('Escape');
  await page.locator('#coding-agent-model').selectOption(model);
  await agent.getByRole('button', { name: '모델 도구 호출 검사', exact: true }).click();
  await expect(agent.locator('.coding-agent__model').getByRole('status')).toContainText('검사 통과');
  await page.getByLabel('작업 명령', { exact: true }).fill('작업안');
  await page.getByLabel('작업 명령', { exact: true }).press('Enter');
  await expect(page.getByLabel('작업 명령', { exact: true })).toHaveValue('작업안\n');
  expect(taskTurns.size).toBe(0);
  await page.getByLabel('작업 명령', { exact: true }).fill('파일을 만들고 테스트해줘');
  await page.locator('#coding-agent-model').focus();
  await page.keyboard.press('Control+Enter');
  const approval = page.locator('.coding-agent__approval');
  await expect(approval).toBeVisible();
  await expect(approval).toContainText('프로젝트 밖');
  await expect(page.getByRole('button', { name: 'Chat', exact: true })).toBeDisabled();
  await page.keyboard.press('Control+Enter');
  expect(taskTurns.get('파일을 만들고 테스트해줘')).toBe(2);
  expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual([]);
  await approval.getByRole('button', { name: '이 명령 실행', exact: true }).click();
  await expect(agent.locator('.coding-agent__command')).toHaveAttribute('aria-busy', 'false');
  await expect(agent.locator('.coding-agent__timeline')).toContainText('승인한 테스트 명령 성공');
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles['hello.txt'])).toBe('hello agent\n');
  expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual(['Write-Output test']);
  await agent.locator('.coding-agent__changes summary').click();
  await expect(agent.locator('.coding-agent__diff')).toContainText('hello agent');
  await page.screenshot({ path: testInfo.outputPath('coding-agent-complete.png'), fullPage: true });

  await page.getByLabel('작업 명령', { exact: true }).evaluate((element: HTMLTextAreaElement) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(element, '중지 IME 단축키 확인');
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Process', code: 'NumpadEnter', keyCode: 229, isComposing: true, ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await expect(approval).toBeVisible();
  await expect(page.getByLabel('작업 명령', { exact: true })).toHaveValue('');
  await expect(agent.getByLabel('제출한 작업')).toContainText('중지 IME 단축키 확인');
  await page.keyboard.press('Escape');
  await expect(approval).toHaveCount(0);
  await expect(agent.locator('.coding-agent__command')).toHaveAttribute('aria-busy', 'false');
  expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual(['Write-Output test']);
});


test('Agent defaults to Qwen3.5-4B-GGUF beside the request input', async ({ page }) => {
  await nativeProject(page, { 'app.js': 'old' });
  await mockModel(page);
  await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: {
    status: 'ok', version: 'test', model_loaded: '', all_models_loaded: [],
  } }));
  await page.goto('/#/agent');
  const composer = page.locator('.coding-agent__composer');
  await expect(composer.locator('button[aria-controls="coding-agent-model-panel"]')).toHaveAttribute('aria-expanded', 'false');
  await expect(composer.locator('button[aria-controls="coding-agent-task-panel"]')).toHaveAttribute('aria-expanded', 'false');
  await expect(composer.locator('#coding-agent-task')).toBeVisible();
  await expect(composer.getByRole('button', { name: '작업 실행', exact: true })).toBeVisible();
  await expect(page.locator('.coding-agent__menu .coding-agent__target-actions')).toBeHidden();
  await expect(composer.locator('.coding-agent__target-actions')).toHaveCount(0);
  await composer.locator('button[aria-controls="coding-agent-model-panel"]').click();
  await composer.locator('button[aria-controls="coding-agent-task-panel"]').click();
  await expect(composer.locator('#coding-agent-model')).toHaveValue(model);
  await composer.locator('#coding-agent-task').fill('Review app.js');
  await expect(composer.getByRole('button', { name: '작업 실행', exact: true })).toBeEnabled();
  await expect(composer.locator('.coding-agent__readiness')).toHaveCount(0);
  await expect(composer.locator('.coding-agent__hint')).toHaveCount(0);
});


test('Agent menu links to one model picker and one project explorer', async ({ page }, testInfo) => {
  await nativeProject(page, { 'app.js': 'old', 'src/components/main.ts': 'export {}' });
  await mockModel(page);
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  await agent.locator('button[aria-controls="coding-agent-model-panel"]').click();
  await agent.locator('button[aria-controls="coding-agent-task-panel"]').click();
  if (!await agent.locator('.coding-agent__settings').evaluate(node => (node as HTMLDetailsElement).open)) await agent.locator('.coding-agent__settings > summary').click();
  await expect(agent.getByLabel('AI 공급자', { exact: true })).toHaveCount(1);
  await expect(agent.locator('#coding-agent-settings-model')).toHaveCount(0);
  await expect(agent.locator('.project-workspace')).toHaveCount(0);
  await agent.locator('.coding-agent__settings > summary').press('Escape');
  await agent.getByRole('navigation', { name: 'Agent 메뉴' }).getByRole('button', { name: '프로젝트', exact: true }).click();
  await expect(page.getByRole('region', { name: '코드 작업실', exact: true })).toBeVisible();
  await expect(page.locator('.code-workspace__root > summary')).toContainText('Agent Test Project');
  const explorer = page.getByRole('navigation', { name: '프로젝트 탐색기' });
  await explorer.locator('summary').filter({ hasText: /^src$/ }).click();
  await explorer.locator('summary').filter({ hasText: /^components$/ }).click();
  await expect(explorer.getByRole('button', { name: 'main.ts', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('agent-menu-project-tree.png') });
  await page.getByRole('button', { name: '모든 폴더 접기', exact: true }).click();
  await expect(explorer.getByRole('button', { name: 'main.ts', exact: true })).toBeHidden();
  await agent.getByRole('navigation', { name: 'Agent 메뉴' }).getByRole('button', { name: '작업 모델', exact: true }).click();
  await expect(agent.locator('#coding-agent-model')).toBeFocused();
  await agent.locator('.coding-agent__composer').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await agent.getByRole('navigation', { name: 'Agent 메뉴' }).getByRole('button', { name: '작업 모델', exact: true }).click();
  await expect(agent.locator('#coding-agent-model')).toBeInViewport();
});

test('Agent animates the command border, reports response metrics, and clears activity on stop', async ({ page }, testInfo) => {
  await nativeProject(page, { 'app.js': 'old' });
  await mockModel(page);
  let requests = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests++;
    const body = route.request().postDataJSON();
    const results = body.messages.filter((item: any) => item.role === 'tool');
    if (requests > 1) await new Promise(resolve => setTimeout(resolve, 5000));
    const message = results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
      : { role: 'assistant', content: '', tool_calls: [{ id: 'probe', type: 'function', function: { name: 'agent_capability_check', arguments: JSON.stringify({ challenge: body.messages[1].content }) } }] };
    await route.fulfill({ json: { choices: [{ message, finish_reason: results.length ? 'stop' : 'tool_calls' }], usage: { prompt_tokens: 321, completion_tokens: 24 }, timings: { predicted_per_second: 12.5 } } });
  });
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  await page.getByLabel('작업 명령', { exact: true }).fill('검토해줘');
  await agent.getByRole('button', { name: '작업 실행', exact: true }).click();
  const command = agent.locator('.coding-agent__command');
  await expect(command).toHaveAttribute('aria-busy', 'true');
  expect(await command.evaluate(el => getComputedStyle(el, '::after').animationName)).toBe('coding-agent-orbit');
  const metrics = agent.getByLabel('작업 실행 통계');
  await expect(metrics).toContainText('321 tok');
  await expect(metrics).toContainText('12.5 tok/s');
  await page.screenshot({ path: testInfo.outputPath('agent-running-glow.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await command.evaluate(el => getComputedStyle(el, '::after').animationName)).toBe('none');
  await page.keyboard.press('Escape');
  await expect(command).toHaveAttribute('aria-busy', 'false');
  await expect(command).not.toHaveClass(/command--busy/);
  await expect(metrics).toContainText('실행 종료');
  await page.getByLabel('작업 명령', { exact: true }).fill('다시 검토해줘');
  await agent.getByRole('button', { name: '작업 실행', exact: true }).click();
  await expect(metrics).toContainText('측정 중');
  await expect(metrics).not.toContainText('321 tok');
  await agent.getByRole('button', { name: '중지', exact: true }).click();
  await expect(command).toHaveAttribute('aria-busy', 'false');
});

test('submitted commands clear the input, queue in order, support cancellation and preserve the next draft', async ({ page }, testInfo) => {
  await nativeProject(page);
  await mockModel(page);
  let releaseFirst!: () => void;
  const gate = new Promise<void>(resolve => { releaseFirst = resolve; });
  const started: string[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const results = body.messages.filter((item: any) => item.role === 'tool');
    const probe = body.tools.some((item: any) => item.function.name === 'agent_capability_check');
    const task = body.messages[1].content;
    const call = (name: string, args: unknown) => ({ id: 'queue-call', type: 'function', function: { name, arguments: JSON.stringify(args) } });
    if (!probe && !results.length) {
      started.push(task);
      if (task === '첫 번째 작업') await gate;
    }
    const message = probe ? results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
      : { role: 'assistant', content: '', tool_calls: [call('agent_capability_check', { challenge: task })] }
      : results.length ? { role: 'assistant', content: task + ' 완료' }
        : { role: 'assistant', content: '', tool_calls: [call('create_project_file', { name: `queue-${started.length}.js`, content: 'export const done = true;' })] };
    await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto('/#/agent');
  await page.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
  const agent = page.locator('.coding-agent');
  const input = page.getByLabel('작업 명령', { exact: true });
  const submitted = agent.getByLabel('제출한 작업');
  await input.fill('첫 번째 작업');
  await input.press('Control+Enter');
  await expect.poll(() => started).toEqual(['첫 번째 작업']);
  await expect(input).toHaveValue('');
  await expect(input).toBeEditable();
  await expect(submitted).toContainText('첫 번째 작업');
  await expect(submitted.getByRole('button', { name: '다시요청', exact: true })).toBeDisabled();
  await expect(submitted.getByRole('button', { name: '편집요청', exact: true })).toBeDisabled();
  await input.fill('취소할 작업');
  await agent.getByRole('button', { name: '대기열에 추가', exact: true }).click();
  await input.fill('세 번째 작업');
  await input.press('Control+Enter');
  await expect(input).toHaveValue('');
  await expect(submitted).toContainText('대기 2개');
  await agent.getByRole('button', { name: '대기 취소: 취소할 작업', exact: true }).click();
  await expect(submitted).toContainText('대기 1개');
  await input.fill('아직 보내지 않은 초안');
  expect(started).toEqual(['첫 번째 작업']);
  const submittedBox = await submitted.boundingBox();
  const inputBox = await input.boundingBox();
  expect(submittedBox!.y + submittedBox!.height).toBeLessThan(inputBox!.y);
  await agent.getByRole('button', { name: '대기열에 추가', exact: true }).scrollIntoViewIfNeeded();
  await expect(agent.getByRole('button', { name: '대기열에 추가', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('agent-command-queue.png') });
  releaseFirst();
  await expect.poll(() => started).toEqual(['첫 번째 작업', '세 번째 작업']);
  await expect(submitted.locator('.coding-agent__submitted-task--done')).toHaveCount(2);
  await expect(submitted.locator('.coding-agent__submitted-task--cancelled')).toHaveCount(1);
  await expect(input).toHaveValue('아직 보내지 않은 초안');
  await expect(agent.locator('.coding-agent__command')).toHaveAttribute('aria-busy', 'false');
  await expect(agent.locator('.coding-agent__timeline')).toContainText('첫 번째 작업 완료');
  await expect(agent.locator('.coding-agent__timeline')).toContainText('세 번째 작업 완료');
  const first = submitted.locator('.coding-agent__submitted-task').first();
  const actions = first.getByRole('group', { name: '요청 동작' });
  const textBox = await first.locator('p').boundingBox();
  const actionsBox = await actions.boundingBox();
  expect(actionsBox!.y).toBeGreaterThanOrEqual(textBox!.y + textBox!.height);
  await page.evaluate(() => {
    const host = window as any;
    const invoke = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = (command: string, args: any) => {
      if (command === 'plugin:clipboard-manager|write_text') { host.__copiedRequest = args.text; return Promise.resolve(); }
      return invoke(command, args);
    };
  });
  await actions.getByRole('button', { name: '요청복사', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__copiedRequest)).toBe('첫 번째 작업');
  await actions.getByRole('button', { name: '편집요청', exact: true }).click();
  await expect(input).toHaveValue('첫 번째 작업');
  await expect(input).toBeFocused();
  expect(started).toEqual(['첫 번째 작업', '세 번째 작업']);
  await input.fill('수정 중인 요청');
  await actions.getByRole('button', { name: '다시요청', exact: true }).click();
  await expect(submitted.locator('.coding-agent__submitted-task--done')).toHaveCount(3);
  expect(started).toEqual(['첫 번째 작업', '세 번째 작업', '첫 번째 작업']);
  await expect(input).toHaveValue('수정 중인 요청');
  await page.screenshot({ path: testInfo.outputPath('agent-request-actions.png') });
});

for (const outcome of ['stop', 'error']) {
  test(`queue pauses after ${outcome} and resumes only on request`, async ({ page }) => {
    await nativeProject(page);
    await mockModel(page);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const started: string[] = [];
    await page.route(/\/api\/v1\/chat\/completions$/, async route => {
      const body = route.request().postDataJSON();
      const results = body.messages.filter((item: any) => item.role === 'tool');
      const probe = body.tools.some((item: any) => item.function.name === 'agent_capability_check');
      const task = body.messages[1].content;
      const call = (name: string, args: unknown) => ({ id: 'pause-call', type: 'function', function: { name, arguments: JSON.stringify(args) } });
      if (!probe && !results.length) {
        started.push(task);
        if (task === '첫 작업') {
          await gate;
          await route.fulfill({ status: 500, json: { error: { message: 'test error' } } });
          return;
        }
      }
      const message = probe ? results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
        : { role: 'assistant', content: '', tool_calls: [call('agent_capability_check', { challenge: task })] }
        : results.length ? { role: 'assistant', content: '다음 작업 완료' }
          : { role: 'assistant', content: '', tool_calls: [call('create_project_file', { name: `queue-${started.length}.js`, content: 'export const done = true;' })] };
      await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
    });
    await page.goto('/#/agent');
  await page.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
    const agent = page.locator('.coding-agent');
    const input = page.getByLabel('작업 명령', { exact: true });
    const submitted = agent.getByLabel('제출한 작업');
    await input.fill('첫 작업');
    await input.press('Control+Enter');
    await expect.poll(() => started).toEqual(['첫 작업']);
    await input.fill('다음 작업');
    await input.press('Control+Enter');
    if (outcome === 'stop') await agent.getByRole('button', { name: '중지', exact: true }).click();
    release();
    await expect(submitted).toContainText('일시정지');
    await expect(agent.locator('.coding-agent__command')).toHaveAttribute('aria-busy', 'false');
    expect(started).toEqual(['첫 작업']);
    await agent.getByRole('button', { name: '대기열 계속 실행', exact: true }).click();
    await expect(submitted.locator('.coding-agent__submitted-task--done')).toHaveCount(1);
    expect(started).toEqual(['첫 작업', '다음 작업']);
  });
}

test('Agent separates the full-width menu and task dock from the editor', async ({ page }, testInfo) => {
  await nativeProject(page, { 'src/main.ts': 'export const answer = 42;' });
  await mockModel(page);
  await page.goto('/#/agent');
  const shell = page.locator('.coding-shell--agent');
  const menu = page.getByRole('navigation', { name: 'Agent 메뉴' });
  const work = page.getByRole('region', { name: 'Agent 작업', exact: true });
  const editor = page.getByRole('region', { name: '코드 작업실', exact: true });
  await expect(editor).toBeVisible();
  await expect(work.getByLabel('작업 명령', { exact: true })).toBeVisible();
  const boxes = await Promise.all([shell.boundingBox(), menu.boundingBox(), editor.boundingBox(), work.boundingBox()]);
  const [frame, top, middle, bottom] = boxes.map(box => box!);
  expect(Math.abs(top.x - frame.x)).toBeLessThan(2);
  expect(Math.abs(top.width - frame.width)).toBeLessThan(2);
  expect(top.y + top.height).toBeLessThanOrEqual(middle.y + 2);
  expect(middle.y + middle.height).toBeLessThanOrEqual(bottom.y + 2);
  expect(Math.abs(bottom.x - frame.x)).toBeLessThan(2);
  expect(Math.abs(bottom.width - frame.width)).toBeLessThan(2);
  await work.getByRole('button', { name: '작업 실행', exact: true }).scrollIntoViewIfNeeded();
  await expect(work.getByRole('button', { name: '작업 실행', exact: true })).toBeInViewport();
  await expect(work.getByRole('button', { name: '중지', exact: true })).toBeInViewport();
  await expect(menu.getByRole('textbox')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('agent-separated-menu-work.png') });
  await menu.getByRole('button', { name: '작업 모델', exact: true }).click();
  await expect(work.getByLabel('작업 모델', { exact: true })).toBeFocused();
  await expect(work.getByLabel('작업 모델', { exact: true })).toBeInViewport();
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(work).toBeHidden();
});

test('Agent history persists runs, restores without execution and supports search, reuse and deletion', async ({ page }) => {
  await nativeProject(page);
  await mockModel(page);
  let requests = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests++;
    const body = route.request().postDataJSON();
    const results = body.messages.filter((message: any) => message.role === 'tool');
    const call = (name: string, args: unknown) => ({ id: 'history-call', type: 'function', function: { name, arguments: JSON.stringify(args) } });
    const probe = body.tools.some((tool: any) => tool.function.name === 'agent_capability_check');
    const message = probe ? (results.length
      ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
      : { role: 'assistant', content: '', tool_calls: [call('agent_capability_check', { challenge: body.messages[1].content })] })
      : results.length ? { role: 'assistant', content: '히스토리 테스트 완료' }
        : { role: 'assistant', content: '', tool_calls: [call('write_project_files', { files: [{ name: 'history.txt', content: 'saved content', expectedContent: null }] })] };
    await route.fulfill({ json: { choices: [{ message, finish_reason: 'tool_calls' in message ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 123, completion_tokens: 45 } } });
  });
  await page.goto('/#/agent');
  await page.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
  const agent = page.locator('.coding-agent');
  await expect(page.locator('.code-workspace__root > summary')).toContainText('Agent Test Project');
  await page.getByLabel('작업 명령', { exact: true }).fill('히스토리 보존 테스트');
  await agent.getByRole('button', { name: '작업 실행', exact: true }).click();
  await expect(agent.locator('.coding-agent__submitted-task--done')).toHaveCount(1);
  await expect(agent).toContainText('자동 저장됨');
  const readRecords = () => page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('lemonade-agent-history', 1);
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    return new Promise<any[]>((resolve, reject) => {
      const request = database.transaction('tasks').objectStore('tasks').getAll();
      request.onsuccess = () => { database.close(); resolve(request.result); }; request.onerror = () => reject(request.error);
    });
  });
  await expect.poll(async () => (await readRecords())[0]?.status).toBe('done');
  const records = await readRecords();
  expect(records[0].events.some((event: any) => event.after === 'saved content')).toBe(true);
  expect(records[0].stats.promptTokens).toBe(123);
  expect(records[0]).not.toHaveProperty('cloud');
  const count = requests;
  await page.reload();
  await expect(agent.getByRole('region', { name: '저장된 작업', exact: true })).toContainText('히스토리 보존 테스트');
  await expect(agent.locator('.coding-agent__timeline')).toContainText('히스토리 테스트 완료');
  expect(requests).toBe(count);
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles)).toEqual({});
  await agent.getByRole('button', { name: '지시 가져오기', exact: true }).click();
  await expect(page.getByLabel('작업 명령', { exact: true })).toHaveValue('히스토리 보존 테스트');
  await page.getByLabel('히스토리 검색').fill('no-match');
  await expect(agent.locator('.coding-agent__history-list article')).toHaveCount(0);
  await page.getByLabel('히스토리 검색').fill('히스토리');
  await expect(agent.locator('.coding-agent__history-list article')).toHaveCount(1);
  await agent.getByRole('button', { name: '새 작업', exact: true }).click();
  await expect(page.getByLabel('작업 명령', { exact: true })).toHaveValue('');
  await expect(agent.locator('.coding-agent__history-list article')).toHaveCount(1);
  page.once('dialog', dialog => dialog.accept());
  await agent.getByRole('button', { name: '히스토리 삭제: 히스토리 보존 테스트', exact: true }).click();
  await expect(agent.locator('.coding-agent__history-list article')).toHaveCount(0);
  await page.reload();
  await expect(agent.getByRole('button', { name: '히스토리 (0)', exact: true })).toBeVisible();
});

test('Agent history treats an interrupted run as stopped without resuming commands', async ({ page }) => {
  await nativeProject(page);
  await mockModel(page);
  await page.goto('/#/agent');
  await expect(page.getByRole('button', { name: '히스토리 (0)', exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>(resolve => {
      const request = indexedDB.open('lemonade-agent-history', 1);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('tasks', 'readwrite');
      transaction.objectStore('tasks').put({ id: 'interrupted', task: '중단된 지시', model: 'test-model', scope: 'old-project', mode: 'plan', created: Date.now(), updated: Date.now(), status: 'running', events: [{ kind: 'tool', text: '명령 승인 대기' }] });
      transaction.oncomplete = () => { database.close(); resolve(); }; transaction.onerror = () => reject(transaction.error);
    });
  });
  let calls = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, route => { calls++; return route.abort(); });
  await page.reload();
  await expect(page.getByRole('region', { name: '저장된 작업', exact: true })).toContainText('중지');
  await expect(page.locator('.coding-agent__timeline')).toContainText('명령 승인 대기');
  await expect(page.locator('.coding-agent__approval')).toHaveCount(0);
  const historyButton = page.locator('.coding-agent__history-list article > button').first();
  await expect(historyButton).toContainText('중단된 지시');
  expect((await historyButton.boundingBox())!.height).toBeGreaterThanOrEqual(70);
  expect(calls).toBe(0);
  expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual([]);
});

test('Agent closes task tabs while preserving neighboring drafts and a usable last tab', async ({ page }) => {
  await nativeProject(page);
  await mockModel(page);
  await page.goto('/#/agent');
  const work = page.getByRole('region', { name: 'Agent 작업', exact: true });
  const input = work.getByLabel('작업 명령', { exact: true });
  const tabs = work.getByRole('tablist', { name: '작업 명령 탭' });
  for (let number = 1; number <= 3; number++) {
    if (number > 1) await work.getByRole('button', { name: '새 작업 명령 추가', exact: true }).click();
    await input.fill(`draft ${number}`);
  }
  await tabs.getByRole('button', { name: '작업 2 탭 닫기', exact: true }).click();
  await expect(input).toHaveValue('draft 3');
  await expect(tabs.getByRole('tab')).toHaveCount(2);
  await tabs.getByRole('button', { name: '작업 3 탭 닫기', exact: true }).click();
  await expect(tabs.getByRole('tab')).toBeFocused();
  await expect(input).toHaveValue('draft 1');
  await work.getByRole('button', { name: '새 작업 명령 추가', exact: true }).click();
  await expect(tabs.getByRole('tab', { name: '작업 4', exact: true })).toHaveAttribute('aria-selected', 'true');
  await tabs.getByRole('tab').first().click();
  await tabs.getByRole('tab').first().press('Delete');
  await expect(tabs.getByRole('tab')).toBeFocused();
  await expect(input).toHaveValue('');
  await input.fill('last draft');
  await tabs.getByRole('button', { name: '작업 4 탭 닫기', exact: true }).click();
  await expect(tabs.getByRole('tab')).toHaveCount(1);
  await expect(tabs.getByRole('tab', { name: '작업 5', exact: true })).toBeFocused();
  await expect(input).toHaveValue('');
  await input.fill('ready for another task');
  await expect(input).toHaveValue('ready for another task');
});

test('Agent docks task commands on each side and keeps six independent tabs', async ({ page }, testInfo) => {
  await nativeProject(page, { 'src/main.ts': 'export {}' });
  await mockModel(page);
  await page.goto('/#/agent');
  const work = page.getByRole('region', { name: 'Agent 작업', exact: true });
  const editor = page.getByRole('region', { name: '코드 작업실', exact: true });
  const input = work.getByLabel('작업 명령', { exact: true });
  const tabs = work.getByRole('tablist', { name: '작업 명령 탭' });
  for (let number = 1; number <= 6; number++) {
    if (number > 1) await work.getByRole('button', { name: '새 작업 명령 추가', exact: true }).click();
    await input.fill(`탭 ${number}의 독립 작업 명령`);
  }
  await expect(tabs.getByRole('tab')).toHaveCount(6);
  for (let number = 1; number <= 6; number++) {
    await tabs.getByRole('tab').nth(number - 1).click();
    await expect(input).toHaveValue(`탭 ${number}의 독립 작업 명령`);
  }
  await tabs.getByRole('tab').first().click();
  await tabs.getByRole('tab').first().press('End');
  await expect(tabs.getByRole('tab').last()).toBeFocused();
  await expect(input).toHaveValue('탭 6의 독립 작업 명령');
  const position = work.getByRole('group', { name: '작업창 위치', exact: true });
  for (const side of ['왼쪽', '오른쪽', '하단']) {
    if (await work.locator('#coding-agent-footer-settings').isHidden()) await work.getByRole('button', { name: '작업 설정', exact: true }).click();
    await position.getByRole('button', { name: side, exact: true }).click();
    await expect(input).toHaveValue('탭 6의 독립 작업 명령');
    const panel = (await work.boundingBox())!;
    const code = (await editor.boundingBox())!;
    if (side === '왼쪽') expect(panel.x + panel.width).toBeLessThanOrEqual(code.x + 2);
    if (side === '오른쪽') expect(code.x + code.width).toBeLessThanOrEqual(panel.x + 2);
    if (side === '하단') expect(code.y + code.height).toBeLessThanOrEqual(panel.y + 2);
    await page.screenshot({ path: testInfo.outputPath(`agent-task-dock-${side}.png`) });
  }
  await position.getByRole('button', { name: '오른쪽', exact: true }).click();
  await page.reload();
  await expect(work).toHaveAttribute('data-dock', 'right');
  await work.getByRole('button', { name: '작업 설정', exact: true }).click();
  await expect(position.getByRole('button', { name: '오른쪽', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Explorer', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(input).toBeVisible();
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(input).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(700);
});

test('Agent keeps settings below commands and collapses them at the bottom of side docks', async ({ page }, testInfo) => {
  await nativeProject(page, { 'main.ts': 'export {}' });
  await mockModel(page);
  await page.goto('/#/agent');
  const work = page.getByRole('region', { name: 'Agent 작업', exact: true });
  const toggle = work.getByRole('button', { name: '작업 설정', exact: true });
  const settings = work.locator('#coding-agent-footer-settings');
  const form = work.locator('.coding-agent__command-form');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect((await settings.boundingBox())!.y).toBeGreaterThanOrEqual((await form.boundingBox())!.y + (await form.boundingBox())!.height);
  await work.getByLabel('작업 명령', { exact: true }).fill('설정 위치를 바꿔도 이 명령은 유지');
  for (const side of ['왼쪽', '오른쪽']) {
    if (await settings.isHidden()) await toggle.click();
    await work.getByRole('group', { name: '작업창 위치' }).getByRole('button', { name: side, exact: true }).click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(settings).toBeHidden();
    await expect(toggle).toBeInViewport();
    const panel = (await work.boundingBox())!;
    const button = (await toggle.boundingBox())!;
    expect(panel.y + panel.height - button.y - button.height).toBeLessThan(25);
    await expect(work.getByLabel('작업 명령', { exact: true })).toHaveValue('설정 위치를 바꿔도 이 명령은 유지');
    await work.getByRole('button', { name: '작업 실행', exact: true }).scrollIntoViewIfNeeded();
  await expect(work.getByRole('button', { name: '작업 실행', exact: true })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`settings-footer-${side}.png`) });
    await page.getByRole('navigation', { name: 'Agent 메뉴' }).getByRole('button', { name: '작업 모델', exact: true }).click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(work.getByLabel('작업 모델', { exact: true })).toBeFocused();
    await toggle.click();
    await expect(settings).toBeHidden();
  }
});


test('Chat and Agent keep independent folders, drafts, saves and restored selections', async ({ page }) => {
  await nativeProject(page, { 'app.js': 'agent-original' });
  await mockModel(page);
  await page.addInitScript(() => {
    const host = window as any, original = host.__TAURI_INTERNALS__.invoke;
    const load = () => JSON.parse(sessionStorage.getItem('scope-fixture') || JSON.stringify({
      chat: { id: 'chat-one', path: 'C:/Documents/Lemonade Chat/one' }, agent: { id: 'agent-one', path: 'C:/AgentProject' },
      files: { 'chat-one': { 'app.js': 'chat-original' }, 'agent-one': { 'app.js': 'agent-original' } }, writes: [],
    }));
    sessionStorage.setItem('scope-fixture', JSON.stringify(load()));
    host.__TAURI_INTERNALS__.invoke = async (command: string, args: any = {}) => {
      const state = load(), scope = args.scope || 'agent';
      const persist = () => sessionStorage.setItem('scope-fixture', JSON.stringify(state));
      if (command === 'restore_project') return state[scope];
      if (command === 'forget_project') { state[scope] = null; persist(); return null; }
      if (command === 'restore_chat_export_folder') return { id: 'export-base', path: 'C:/Documents' };
      if (command === 'create_chat_export_folder') { state.chat = { id: 'chat-output', path: 'C:/Documents/Lemonade Chat/' + args.name }; state.files['chat-output'] = {}; persist(); return state.chat; }
      if (command === 'list_project_files') return { files: Object.keys(state.files[args.id] || {}), directories: [], truncated: false };
      if (command === 'list_project_directory') { const entries = Object.keys(state.files[args.id] || {}).map(name => ({ name, path: name, kind: 'file' })); return { entries, total: entries.length, nextOffset: null }; }
      if (command === 'read_project_file') return state.files[args.id][args.name];
      if (command === 'write_project_files') { for (const file of args.files) state.files[args.id][file.name] = file.content; state.writes.push(args.id); persist(); return null; }
      return original(command, args);
    };
    const conversation = { id: 'scope-chat', title: 'Chat 파일', model: null, updatedAt: Date.now(), messages: [
      { role: 'user', content: '분석 코드를 만들어 줘' }, { role: 'assistant', content: '```r filename=analysis.R\nx <- 1\n```' },
    ] };
    localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [conversation] }));
    localStorage.setItem('lemonade:active_conversation', conversation.id);
    localStorage.setItem('lemonade:persist_conversations', 'true');
  });
  await page.goto('/#/chat');
  const chat = page.locator('#code-workspace-panel-chat'), agent = page.locator('#code-workspace-panel-agent');
  const chatEditor = chat.getByLabel('코드 파일 내용', { exact: true }), agentEditor = agent.getByLabel('코드 파일 내용', { exact: true });
  await expect(chat).toBeVisible();
  await expect(chat.locator('header')).toContainText('Chat 파일');
  await chat.locator('.code-workspace__file[title="app.js"]').click();
  await expect(chatEditor).toHaveValue('chat-original');
  await chatEditor.fill('chat-draft');
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(agent).toBeVisible();
  await expect(agent.locator('header')).toContainText('C:/AgentProject');
  await expect(agent.getByRole('tab', { name: /app.js/ })).toHaveCount(0);
  await agent.locator('.code-workspace__file[title="app.js"]').click();
  await agentEditor.fill('agent-draft');
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(chatEditor).toHaveValue('chat-draft');
  await chatEditor.press('Control+s');
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('scope-fixture')!).writes)).toEqual(['chat-one']);
  await page.getByRole('button', { name: 'Chat 새 폴더에 저장 (1)', exact: true }).click();
  const panel = page.getByRole('group', { name: '새 폴더 저장 설정', exact: true });
  await panel.getByRole('textbox', { name: '새 폴더 이름', exact: true }).fill('수시 생성');
  await panel.getByRole('button', { name: '폴더 생성·저장 허용', exact: true }).click();
  await expect(chat.locator('header')).toContainText('C:/Documents/Lemonade Chat/수시 생성');
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(agentEditor).toHaveValue('agent-draft');
  await expect(agent.locator('header')).toContainText('C:/AgentProject');
  await agentEditor.press('Control+s');
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('scope-fixture')!).writes)).toEqual(['chat-one', 'chat-output', 'agent-one']);
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await chat.getByRole('button', { name: 'Chat 파일 폴더 연결 해제', exact: true }).click();
  page.on('dialog', dialog => dialog.accept());
  await page.reload();
  await expect(chat.locator('header')).not.toContainText('C:/AgentProject');
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(agent.locator('header')).toContainText('C:/AgentProject');
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('scope-fixture')!).files)).toMatchObject({
    'chat-one': { 'app.js': 'chat-draft' }, 'chat-output': { 'analysis.R': 'x <- 1\n' }, 'agent-one': { 'app.js': 'agent-draft' },
  });
});


test('history command actions copy, edit without execution and retry while preserving the draft', async ({ page }, testInfo) => {
  await nativeProject(page);
  await mockModel(page);
  const started: string[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const results = body.messages.filter((message: any) => message.role === 'tool');
    const probe = body.tools.some((tool: any) => tool.function.name === 'agent_capability_check');
    const task = body.messages[1].content;
    if (!probe && !results.length) started.push(task);
    const message = probe ? results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
      : { role: 'assistant', content: '', tool_calls: [{ id: 'history-actions-probe', type: 'function', function: { name: 'agent_capability_check', arguments: JSON.stringify({ challenge: task }) } }] }
      : results.length ? { role: 'assistant', content: '작업 완료' }
        : { role: 'assistant', content: '', tool_calls: [{ id: 'history-actions-list', type: 'function', function: { name: 'create_project_file', arguments: JSON.stringify({ name: `history-${started.length}.js`, content: 'export const done = true;' }) } }] };
    await route.fulfill({ json: { choices: [{ message, finish_reason: 'tool_calls' in message ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto('/#/agent');
  await page.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
  const agent = page.locator('.coding-agent');
  const input = page.getByLabel('작업 명령', { exact: true });
  await input.fill('저장한 작업 명령');
  await input.press('Control+Enter');
  await expect(agent.locator('.coding-agent__submitted-task--done')).toHaveCount(1);
  await page.reload();
  await page.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
  const history = page.getByRole('region', { name: 'Agent 히스토리', exact: true });
  await expect(history).toBeVisible();
  const actions = history.getByRole('group', { name: '작업 명령 동작: 저장한 작업 명령', exact: true });
  await page.evaluate(() => {
    const host = window as any, invoke = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = (command: string, args: any) => {
      if (command === 'plugin:clipboard-manager|write_text') { host.__copiedRequest = args.text; return Promise.resolve(); }
      return invoke(command, args);
    };
  });
  await actions.getByRole('button', { name: '복사', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__copiedRequest)).toBe('저장한 작업 명령');
  await actions.getByRole('button', { name: '편집', exact: true }).click();
  await expect(input).toHaveValue('저장한 작업 명령');
  await expect(input).toBeFocused();
  expect(started).toEqual(['저장한 작업 명령']);
  await input.fill('편집 중인 새 명령');
  await actions.getByRole('button', { name: '다시요청', exact: true }).click();
  await expect(agent.locator('.coding-agent__submitted-task--done')).toHaveCount(1);
  expect(started).toEqual(['저장한 작업 명령', '저장한 작업 명령']);
  await expect(input).toHaveValue('편집 중인 새 명령');
  await page.screenshot({ path: testInfo.outputPath('history-command-actions.png') });
});

for (const permission of ['ask', 'partial', 'auto', 'switch'] as const) {
  test(`Agent permission ${permission} gates writes and commands and reveals nested generated files`, async ({ page }) => {
    await nativeProject(page);
    await page.addInitScript(() => {
      const host = window as any;
      const invoke = host.__TAURI_INTERNALS__.invoke;
      host.__TAURI_INTERNALS__.invoke = async (name: string, args: any) => {
        const result = await invoke(name, args);
        if (name === 'run_project_command') host.__agentWrittenFiles['build/output.txt'] = 'command artifact';
        return result;
      };
    });
    await mockModel(page);
    await page.route(/\/api\/v1\/chat\/completions$/, async route => {
      const body = route.request().postDataJSON();
      const results = body.messages.filter((item: any) => item.role === 'tool');
      const call = (name: string, args: unknown) => ({ id: name, type: 'function', function: { name, arguments: JSON.stringify(args) } });
      let message: any;
      if (body.tools.some((item: any) => item.function.name === 'agent_capability_check')) {
        message = results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
          : { role: 'assistant', tool_calls: [call('agent_capability_check', { challenge: body.messages[1].content })] };
      } else if (!results.length) message = { role: 'assistant', tool_calls: [call('create_project_file', { name: 'src/generated/app.py', content: 'print(42)' })] };
      else if (results.length === 1) message = { role: 'assistant', tool_calls: [call('run_project_command', { command: 'Write-Output permission-test' })] };
      else if (permission === 'switch' && results.length === 2) message = { role: 'assistant', tool_calls: [call('run_project_command', { command: 'Write-Output next-command' })] };
      else message = { role: 'assistant', content: '권한 방식 검증 완료' };
      await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
    });
    await page.goto('/#/agent');
    const agent = page.locator('.coding-agent');
    const permissions = agent.getByLabel('권한 승인 방식', { exact: true });
    await expect(permissions.locator('option')).toHaveText(['자동 승인', '중요한 것만 승인', '승인']);
    await expect(permissions).toHaveValue('partial');
    await permissions.selectOption(permission === 'switch' ? 'ask' : permission);
    await expect(page.locator('#coding-agent-permission-description')).toContainText(permission === 'auto' ? '모두 자동 승인' : permission === 'partial' ? '모든 셸 명령' : '매번 승인');
    await page.getByLabel('작업 명령', { exact: true }).fill('중첩 파일 생성 및 테스트');
    await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
    const approval = page.locator('.coding-agent__approval');
    if (permission === 'ask' || permission === 'switch') {
      await expect(approval).toContainText('파일 편집 승인');
      expect(await page.evaluate(() => (window as any).__agentWrittenFiles)).toEqual({});
      if (permission === 'switch') {
        await expect(permissions).toBeEnabled();
        await approval.getByRole('button', { name: '중요한 것만 승인', exact: true }).click();
        await expect(permissions).toHaveValue('partial');
      } else await approval.getByRole('button', { name: '이 편집 승인', exact: true }).click();
    }
    const explorer = page.locator('#code-workspace-panel-agent');
    await expect(explorer.getByRole('button', { name: /app.py/ })).toBeVisible();
    if (permission !== 'auto') {
      await expect(approval).toContainText('명령 실행 승인');
      expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual([]);
      if (permission === 'switch') {
        await approval.getByRole('button', { name: '승인', exact: true }).click();
        await expect(approval).toBeVisible();
        expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual([]);
        await approval.getByRole('button', { name: '자동 승인', exact: true }).click();
      } else await approval.getByRole('button', { name: '이 명령 실행', exact: true }).click();
    }
    await expect(agent.locator('.coding-agent__command')).toHaveAttribute('aria-busy', 'false');
    expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual(permission === 'switch' ? ['Write-Output permission-test', 'Write-Output next-command'] : ['Write-Output permission-test']);
    expect(await page.evaluate(() => (window as any).__agentWrittenFiles['src/generated/app.py'])).toBe('print(42)');
    await expect(explorer.getByRole('button', { name: /output.txt/ })).toBeVisible();
    await expect(approval).toHaveCount(0);
  });
}

for (const recover of [true, false]) {
  test(`Agent rejects empty implementation and ${recover ? 'recovers into real source creation' : 'shows a visible failure'}`, async ({ page }, testInfo) => {
    await nativeProject(page, { 'requirements.txt': 'reportlab' });
    await mockModel(page);
    let round = 0;
    let implementationRequests = 0;
    await page.route(/\/api\/v1\/chat\/completions$/, async route => {
      const body = route.request().postDataJSON();
      const results = body.messages.filter((item: any) => item.role === 'tool');
      const call = (name: string, args: unknown) => ({ id: 'recovery-call-' + round, type: 'function', function: { name, arguments: JSON.stringify(args) } });
      let message: any;
      if (body.tools.some((item: any) => item.function.name === 'agent_capability_check')) {
        message = results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
          : { role: 'assistant', tool_calls: [call('agent_capability_check', { challenge: body.messages[1].content })] };
      } else {
        if (body.tool_choice === 'required') implementationRequests++;
        if (recover && round === 0) message = { role: 'assistant', tool_calls: [call('read_project_file', { name: 'requirements.txt' })] };
        else if (recover && round === 1) message = { role: 'assistant', content: '앱 구현 완료' };
        else if (recover && round === 2) {
          expect(body.tool_choice).toBe('required');
          expect(body.tools.every((item: any) => ['create_project_file', 'append_project_file', 'read_project_file', 'edit_project_file'].includes(item.function.name))).toBe(true);
          message = { role: 'assistant', tool_calls: [call('create_project_file', { name: 'src/main.py', content: 'print("created")' })] };
        } else message = { role: 'assistant', content: '앱 구현 완료' };
        round++;
      }
      await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
    });
    await page.goto('/#/agent');
  await page.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
    const agent = page.locator('.coding-agent');
    await page.getByLabel('작업 명령', { exact: true }).fill('PDF 변환 앱을 만들어줘');
    await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
    await expect.poll(() => round).toBeGreaterThanOrEqual(3);
    await expect(agent.locator('.coding-agent__command')).toHaveAttribute('aria-busy', 'false');
    if (recover) {
      expect(await page.evaluate(() => (window as any).__agentWrittenFiles['src/main.py'])).toBe('print("created")');
      await expect(page.locator('#code-workspace-panel-agent').getByRole('button', { name: /main.py/ })).toBeVisible();
      await expect(agent.getByLabel('제출한 작업')).toContainText('완료');
    } else {
      expect(await page.evaluate(() => (window as any).__agentWrittenFiles)).toEqual({ 'requirements.txt': 'reportlab' });
      await expect(agent.getByLabel('제출한 작업')).toContainText('오류');
      await expect(agent.locator('.coding-agent__composer .coding-agent__notice-text').filter({ hasText: '실제 파일을 생성·수정하지 못했습니다' })).toBeVisible();
      await expect(agent.locator('.coding-agent__results')).toHaveAttribute('open', '');
    }
    expect(implementationRequests).toBeGreaterThan(0);
    await page.screenshot({ path: testInfo.outputPath(recover ? 'agent-source-recovery.png' : 'agent-visible-failure.png') });
  });
}

test('agent and plan are independent checkboxes and an empty selection blocks execution', async ({ page }) => {
  await nativeProject(page, { 'app.js': 'hello' });
  await mockModel(page);
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent').getByRole('checkbox', { name: 'agent', exact: true });
  const plan = page.locator('.coding-agent').getByRole('checkbox', { name: 'plan', exact: true });
  await expect(agent).toBeChecked();
  await expect(plan).not.toBeChecked();
  await plan.check();
  await expect(agent).toBeChecked();
  await expect(plan).toBeChecked();
  await expect(page.locator('.coding-agent__stage-summary')).toContainText('plan → agent');
  await agent.uncheck();
  await expect(plan).toBeChecked();
  await expect(page.locator('.coding-agent__stage-summary')).toContainText('plan만 실행');
  await plan.uncheck();
  await page.getByLabel('작업 명령', { exact: true }).fill('파일을 확인해 줘');
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.coding-agent__composer .coding-agent__notice-text').filter({ hasText: 'agent 또는 plan을 선택' })).toContainText('agent 또는 plan을 선택');
  await agent.check();
  await expect(plan).not.toBeChecked();
  await expect(page.locator('.coding-agent__stage-summary')).toContainText('agent만 실행');
});

test('Agent recovers from truncated creation and saves subsequent chunks', async ({ page }) => {
  await nativeProject(page);
  await mockModel(page);
  let writes = 0;
  let truncated = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const results = body.messages.filter((item: any) => item.role === 'tool');
    const probe = body.tools.some((item: any) => item.function.name === 'agent_capability_check');
    const call = (name: string, args: unknown) => ({ id: `chunk-${writes}`, type: 'function', function: { name, arguments: JSON.stringify(args) } });
    let message: any;
    let finish = 'tool_calls';
    if (probe) message = results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
      : { role: 'assistant', tool_calls: [call('agent_capability_check', { challenge: body.messages[1].content })] };
    else if (!body.messages.some((item: any) => String(item.content).includes('NONE of its tool calls ran'))) {
      truncated++;
      message = { role: 'assistant', tool_calls: [{ id: 'partial', type: 'function', function: { name: 'create_project_file', arguments: '{"name":"src/main.py","content":"incomplete' } }] };
      finish = 'length';
    } else if (writes++ === 0) message = { role: 'assistant', tool_calls: [call('create_project_file', { name: 'src/main.py', content: 'def main():\n' })] };
    else if (writes === 2) message = { role: 'assistant', tool_calls: [call('append_project_file', { name: 'src/main.py', content: '    print(42)\n\nmain()\n' })] };
    else message = { role: 'assistant', content: '저장 완료' };
    if (!message.tool_calls && finish !== 'length') finish = 'stop';
    await route.fulfill({ json: { choices: [{ message, finish_reason: finish }] } });
  });
  await page.goto('/#/agent');
  await page.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
  await page.getByLabel('작업 명령', { exact: true }).fill('Python 앱을 만들어줘');
  await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
  const agent = page.locator('.coding-agent');
  await expect(agent.locator('.coding-agent__submitted-task--done')).toHaveCount(1);
  expect(truncated).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles['src/main.py'])).toBe('def main():\n    print(42)\n\nmain()\n');
  await expect(agent.locator('.coding-agent__timeline')).toContainText('작은 파일 조각');
});


test('Agent continues project conversation in one tab, isolates new work, and restores a saved conversation', async ({ page }) => {
  await nativeProject(page);
  await mockModel(page);
  const contexts: Record<string, string> = {};
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const results = body.messages.filter((item: any) => item.role === 'tool');
    const probe = body.tools.some((item: any) => item.function.name === 'agent_capability_check');
    const task = body.messages[1].content;
    const call = (name: string, args: unknown) => ({ id: `${name}-${results.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } });
    let message: any;
    if (probe) {
      message = results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
        : { role: 'assistant', tool_calls: [call('agent_capability_check', { challenge: task })] };
    } else {
      if (!results.length) contexts[task] = body.messages[0].content;
      const followUp = task === 'FOLLOW_UP_THEME';
      if (!results.length) message = { role: 'assistant', tool_calls: [followUp
        ? call('read_project_file', { name: 'app.js' })
        : call('create_project_file', { name: task === 'FIRST_APP' ? 'app.js' : `${task}.js`, content: 'export const theme = "light";' })] };
      else if (followUp && results.length === 1) message = { role: 'assistant', tool_calls: [call('edit_project_file', { name: 'app.js', oldText: '"light"', newText: '"dark"' })] };
      else if (results.length === (followUp ? 2 : 1)) message = { role: 'assistant', tool_calls: [call('run_project_command', { command: 'node --check app.js' })] };
      else message = { role: 'assistant', content: `Completed ${task}` };
    }
    await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  const input = page.getByLabel('작업 명령', { exact: true });
  await agent.getByLabel('권한 승인 방식', { exact: true }).selectOption('auto');
  const run = async (task: string) => {
    await input.fill(task);
    await input.press('Control+Enter');
    await expect(agent.locator('.coding-agent__submitted-task').filter({ hasText: task })).toHaveClass(/--done/);
  };
  await run('FIRST_APP');
  await run('FOLLOW_UP_THEME');
  expect(contexts.FOLLOW_UP_THEME).toContain('FIRST_APP');
  expect(contexts.FOLLOW_UP_THEME).toContain('Completed FIRST_APP');
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles['app.js'])).toBe('export const theme = "dark";');
  expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toHaveLength(2);
  await agent.getByRole('button', { name: '새 작업 명령 추가', exact: true }).click();
  await run('SEPARATE_TAB');
  expect(contexts.SEPARATE_TAB).not.toContain('Previous conversation in this project');
  await agent.getByRole('button', { name: '새 작업', exact: true }).click();
  await run('RESET_WORK');
  expect(contexts.RESET_WORK).not.toContain('Previous conversation in this project');
  await page.reload();
  await expect(agent.getByRole('region', { name: '저장된 작업', exact: true })).toContainText('RESET_WORK');
  await agent.getByRole('button', { name: '이 작업 이어가기', exact: true }).click();
  await expect(agent.locator('.coding-agent__composer')).toContainText('이 탭·작업 범위의 이전 작업 1개');
  await agent.getByLabel('권한 승인 방식', { exact: true }).selectOption('auto');
  await run('RESTORED_FOLLOW_UP');
  expect(contexts.RESTORED_FOLLOW_UP).toContain('RESET_WORK');
  expect(contexts.RESTORED_FOLLOW_UP).toContain('Completed RESET_WORK');
});

test('Agent opens collapsed work results on submit and keeps pending progress visible in the composer', async ({ page }) => {
  await nativeProject(page);
  await mockModel(page);
  await page.addInitScript(() => localStorage.setItem('jena_agent_work_panel', JSON.stringify({ position: 'right', collapsed: true })));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const results = body.messages.filter((item: any) => item.role === 'tool');
    const probe = body.tools.some((item: any) => item.function.name === 'agent_capability_check');
    const call = (name: string, args: unknown) => ({ id: 'progress-call', type: 'function', function: { name, arguments: JSON.stringify(args) } });
    if (!probe && !results.length) await gate;
    const message = probe ? results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
      : { role: 'assistant', tool_calls: [call('agent_capability_check', { challenge: body.messages[1].content })] }
      : results.length ? { role: 'assistant', content: 'source saved' }
        : { role: 'assistant', tool_calls: [call('create_project_file', { name: 'main.py', content: 'print(42)' })] };
    await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  const panel = page.locator('#coding-agent-work-panel');
  await expect(panel).toBeHidden();
  await agent.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
  try {
    await page.getByLabel('작업 명령', { exact: true }).fill('Create a small Python app');
    await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
    await expect(panel).toBeVisible();
    const progress = agent.locator('.coding-agent__composer [role="status"]').filter({ hasText: '작업 단계 1/48' });
    await expect(progress).toBeVisible();
    await agent.getByRole('button', { name: '작업내용 접기', exact: true }).click();
    await expect(panel).toBeHidden();
    await expect(progress).toBeVisible();
  } finally { release(); }
  await expect(agent.locator('.coding-agent__submitted-task--done')).toHaveCount(1);
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles['main.py'])).toBe('print(42)');
});


test('Agent context tokens persist by role and reject invalid values', async ({ page }, testInfo) => {
  await nativeProject(page);
  await mockModel(page);
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  await agent.locator('button[aria-controls="coding-agent-model-panel"]').click();
  const input = agent.getByLabel('Context 토큰', { exact: true });
  await expect(input).toHaveValue('8192');
  await input.fill('32768');
  await input.blur();
  await agent.getByRole('checkbox', { name: 'plan', exact: true }).check();
  await expect(input).toHaveValue('8192');
  await input.fill('16384');
  await input.blur();
  await agent.getByRole('checkbox', { name: 'agent', exact: true }).uncheck();
  await agent.getByRole('checkbox', { name: 'agent', exact: true }).check();
  await expect(input).toHaveValue('32768');
  await input.fill('100');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.blur();
  await expect(input).toHaveValue('32768');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jena_agent_context_tokens')!))).toEqual({ agent: 32768, plan: 16384 });
  await page.reload();
  await agent.locator('button[aria-controls="coding-agent-model-panel"]').click();
  await expect(input).toHaveValue('32768');
  await page.screenshot({ path: testInfo.outputPath('agent-context-setting.png') });
});

for (const outcome of ['finish', 'disconnect', 'stop'] as const) {
  test(`Agent streams code before saving and retains preview after ${outcome}`, async ({ page }, testInfo) => {
    await nativeProject(page);
    await mockModel(page);
    await page.addInitScript(() => {
      const host = window as any;
      const original = window.fetch.bind(window);
      host.__streamRequests = [];
      window.fetch = async (input: any, init?: RequestInit) => {
        if (!String(input).includes('/api/v1/chat/completions')) return original(input, init);
        const body = JSON.parse(String(init?.body || '{}'));
        const probe = body.tools?.some((tool: any) => tool.function.name === 'agent_capability_check');
        const results = body.messages.filter((message: any) => message.role === 'tool');
        const json = (message: any) => new Response(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] }), { headers: { 'Content-Type': 'application/json' } });
        if (probe) return json(results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt } : { role: 'assistant', tool_calls: [{ id: 'probe', type: 'function', function: { name: 'agent_capability_check', arguments: JSON.stringify({ challenge: body.messages[1].content }) } }] });
        host.__streamRequests.push(body.stream);
        if (results.length) return json({ role: 'assistant', content: '스트리밍 파일 저장 완료' });
        const encode = (delta: any, finish_reason: string | null = null) => new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
        return new Response(new ReadableStream({ start(controller) {
          controller.enqueue(encode({ tool_calls: [{ index: 0, id: 'live-code', function: { name: 'create_project_file', arguments: '{"name":"main.py","content":"print(' } }] }));
          host.__finishAgentStream = () => { controller.enqueue(encode({ tool_calls: [{ index: 0, function: { arguments: '42)"}' } }] }, 'tool_calls')); controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); controller.close(); };
          host.__failAgentStream = () => controller.error(new Error('test connection lost'));
        } }), { headers: { 'Content-Type': 'text/event-stream' } });
      };
    });
    await page.goto('/#/agent');
    const agent = page.locator('.coding-agent');
    await agent.getByRole('checkbox', { name: /명령 실행 허용/ }).uncheck();
    await page.getByLabel('작업 명령', { exact: true }).fill('Create a tiny Python app');
    await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
    const live = agent.getByRole('region', { name: 'Agent 실시간 작업' });
    await expect(live).toContainText('main.py');
    await expect(live).toContainText('print(');
    await expect(live).toContainText('수신 중');
    expect(await page.evaluate(() => (window as any).__agentWrittenFiles)).toEqual({});
    await agent.locator('.coding-agent__results > summary').click();
    await expect(agent.locator('.coding-agent__results')).not.toHaveAttribute('open', '');
    await expect(live).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`agent-live-${outcome}.png`) });
    if (outcome === 'finish') {
      await page.evaluate(() => (window as any).__finishAgentStream());
      await expect(agent.locator('.coding-agent__submitted-task--done')).toHaveCount(1);
      expect(await page.evaluate(() => (window as any).__agentWrittenFiles['main.py'])).toBe('print(42)');
    } else {
      if (outcome === 'stop') await agent.getByRole('button', { name: '중지', exact: true }).click();
      else await page.evaluate(() => (window as any).__failAgentStream());
      await expect(agent.locator(`.coding-agent__submitted-task--${outcome === 'stop' ? 'stopped' : 'error'}`)).toHaveCount(1);
      await expect(live).toContainText('중단된 응답');
      await expect(live).toContainText('print(');
      expect(await page.evaluate(() => (window as any).__agentWrittenFiles)).toEqual({});
      await page.reload();
      await expect(live).toContainText('print(');
      await expect(live).toContainText('중단된 응답');
    }
    expect(await page.evaluate(() => (window as any).__streamRequests.every(Boolean))).toBe(true);
  });
}

test('Agent shows command output before the native command resolves', async ({ page }) => {
  await nativeProject(page);
  await mockModel(page);
  await page.addInitScript(() => {
    const host = window as any;
    const original = host.__TAURI_INTERNALS__.invoke;
    host.__TAURI_INTERNALS__.invoke = async (name: string, args: any) => {
      if (name !== 'run_project_command') return original(name, args);
      args.onOutput.onmessage({ stream: 'stdout', text: 'first live command output' });
      return new Promise(resolve => { host.__finishCommand = () => resolve({ stdout: 'first live command output\nfinished', stderr: '', exitCode: 0, timedOut: false }); });
    };
  });
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON();
    const results = body.messages.filter((item: any) => item.role === 'tool');
    const probe = body.tools.some((item: any) => item.function.name === 'agent_capability_check');
    const call = (name: string, args: any) => ({ id: 'command', type: 'function', function: { name, arguments: JSON.stringify(args) } });
    const message = probe ? results.length ? { role: 'assistant', content: JSON.parse(results[0].content).receipt }
      : { role: 'assistant', tool_calls: [call('agent_capability_check', { challenge: body.messages[1].content })] }
      : results.length ? { role: 'assistant', content: 'validation done' } : { role: 'assistant', tool_calls: [call('run_project_command', { command: 'Write-Output test' })] };
    await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  await agent.getByLabel('권한 승인 방식', { exact: true }).selectOption('auto');
  await page.getByLabel('작업 명령', { exact: true }).fill('Test project');
  await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
  const live = agent.getByRole('region', { name: 'Agent 실시간 작업' });
  await expect(live).toContainText('명령 실행 중');
  await expect(live).toContainText('first live command output');
  await expect(agent.locator('.coding-agent__submitted-task--running')).toHaveCount(1);
  await page.evaluate(() => (window as any).__finishCommand());
  await expect(agent.locator('.coding-agent__submitted-task--done')).toHaveCount(1);
});
