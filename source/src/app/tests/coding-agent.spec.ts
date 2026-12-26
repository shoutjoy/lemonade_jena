import { expect, test, type Page } from '@playwright/test';

const model = 'Qwen3.5-4B-GGUF';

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
  await page.getByRole('button', { name: 'Plan · 계획', exact: true }).click();
  await expect(provider).toHaveValue('local');
  await provider.selectOption('custom');
  await page.getByRole('button', { name: '코드 분석', exact: true }).click();
  await expect(provider).toHaveValue('custom');
  await expect(models).toHaveValue('cloud-new');
  await provider.selectOption('local');
  await expect(models).toHaveValue(model);
  await page.getByRole('button', { name: 'Agent · 구현', exact: true }).click();
  await expect(provider).toHaveValue('custom');
  const settings = await page.evaluate(() => JSON.parse(localStorage.getItem('jena_cloud_ai_settings_v1')!));
  expect(settings.roles).toEqual({ chat: 'local', plan: 'local', agent: 'custom-test' });
  expect(settings.profiles[0].model).toBe('cloud-new');
});

async function mockModel(page: Page) {
  await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: {
    status: 'ok', version: 'test', model_loaded: model,
    all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', device: 'cpu' }],
  } }));
  await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [
    { id: model, labels: ['chat', 'tool-calling'], downloaded: true, recipe: 'llamacpp' },
    { id: 'Mock-Image', labels: ['image'], downloaded: true },
  ] } }));
}

async function nativeProject(page: Page, initialFiles: Record<string, string> = {}) {
  await page.addInitScript((initialFiles) => {
    const host = window as unknown as Record<string, any>;
    const files: Record<string, string> = { ...initialFiles };
    host.__agentExecutedCommands = [];
    host.__agentWrittenFiles = files;
    host.__TAURI_INTERNALS__ = {
      invoke: async (command: string, args: Record<string, any> = {}) => {
        if (command === 'restore_project' || command === 'select_project') return { id: 'test-project', path: 'C:\\Agent Test Project' };
        if (command === 'list_project_files') return { files: Object.keys(files), directories: [], truncated: false };
        if (command === 'list_project_directory') return { entries: [], total: 0, nextOffset: null };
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

test('Agent navigation explains browser limitation and requires a native project', async ({ page }) => {
  await mockModel(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(page).toHaveURL(/#\/agent$/);
  await expect(page.getByRole('heading', { name: '코딩 에이전트', exact: true })).toBeVisible();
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
  await agent.locator('.coding-agent__settings > summary').click();
  await agent.locator('.coding-agent__results > summary').click();
  const composer = await agent.locator('.coding-agent__composer').boundingBox();
  const panel = await agent.boundingBox();
  expect(Math.abs(composer!.y + composer!.height - panel!.y - panel!.height)).toBeLessThan(2);
  await page.locator('#coding-agent-model').selectOption(model);
  await page.getByLabel('편집할 파일 경로', { exact: true }).fill('app.js');
  await agent.getByRole('button', { name: '파일 지정', exact: true }).click();
  await expect(page.getByLabel('현재 작업 범위')).toContainText('지정 파일 · app.js');
  await expect(agent.getByLabel('승인 후 명령 실행')).toBeDisabled();
  await agent.getByRole('button', { name: '오류 수정', exact: true }).click();
  await page.getByLabel('작업 명령', { exact: true }).press('Control+Enter');
  await expect(agent.locator('.coding-agent__timeline')).toContainText('지정 파일 수정 완료');
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles)).toEqual({ 'app.js': 'new', 'other.js': 'keep' });
  expect(toolNames.every(names => !names.includes('run_project_command') && !names.includes('list_project_files'))).toBe(true);
  await page.getByLabel('작업 방식', { exact: true }).selectOption('review');
  await page.getByLabel('작업 명령', { exact: true }).fill('검토해줘');
  await agent.getByRole('button', { name: '작업 실행', exact: true }).click();
  await expect(agent.locator('.coding-agent__timeline')).toContainText('읽기 전용 검토 완료');
  expect(toolNames.at(-1)).toEqual(['read_project_file']);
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
  await agent.locator('.coding-agent__settings > summary').click();
  await agent.locator('.coding-agent__results > summary').click();
  const composer = await agent.locator('.coding-agent__composer').boundingBox();
  const panel = await agent.boundingBox();
  expect(Math.abs(composer!.y + composer!.height - panel!.y - panel!.height)).toBeLessThan(2);
  await page.locator('#coding-agent-model').selectOption(model);
  await expect(agent.locator('.project-workspace summary')).toContainText('Agent Test Project');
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
  await agent.getByRole('button', { name: '대상 해제', exact: true }).click();
  await editor.fill('before\nlatest\nafter\n');
  await agent.getByRole('button', { name: '현재 파일 지정', exact: true }).click();
  await expect(page.getByLabel('현재 작업 범위')).toContainText('지정 파일 · app.js');
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles['app.js'])).toBe('before\nlatest\nafter\n');
  await page.locator('#code-workspace-panel').getByRole('button', { name: '코드 보기', exact: true }).click();
  await page.locator('.code-workspace__source').focus();
  await page.locator('.code-workspace__source code').evaluate(element => {
    const range = document.createRange(); range.selectNodeContents(element);
    const selected = window.getSelection()!; selected.removeAllRanges(); selected.addRange(range);
  });
  await page.keyboard.press('Control+l');
  await expect(page.getByLabel('현재 작업 범위')).toContainText('선택 영역 · app.js · 1~3줄');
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
      else if (turn === 0) message = { role: 'assistant', content: '테스트 파일을 만들고 검증하겠습니다.', tool_calls: [call('write_project_files', { files: [{ name: 'hello.txt', content: 'hello agent\n', expectedContent: null }] })] };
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
  await agent.locator('.coding-agent__settings > summary').click();
  await agent.locator('.coding-agent__results > summary').click();
  const composer = await agent.locator('.coding-agent__composer').boundingBox();
  const panel = await agent.boundingBox();
  expect(Math.abs(composer!.y + composer!.height - panel!.y - panel!.height)).toBeLessThan(2);
  await expect(agent.getByRole('heading', { name: '코딩 에이전트', exact: true })).toBeVisible();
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
  await expect(page.locator('.coding-agent__scroll .coding-agent__target-actions')).toBeVisible();
  await expect(composer.locator('.coding-agent__target-actions')).toHaveCount(0);
  await composer.locator('button[aria-controls="coding-agent-model-panel"]').click();
  await composer.locator('button[aria-controls="coding-agent-task-panel"]').click();
  await expect(composer.locator('#coding-agent-model')).toHaveValue(model);
  await composer.locator('#coding-agent-task').fill('Review app.js');
  await expect(composer.getByRole('button', { name: '작업 실행', exact: true })).toBeEnabled();
  await expect(composer.locator('.coding-agent__readiness')).toHaveCount(0);
  await expect(composer.locator('.coding-agent__hint')).toHaveCount(0);
});


test('Model settings remain available in settings and while the composer is scrolled', async ({ page }) => {
  await nativeProject(page, { 'app.js': 'old' });
  await mockModel(page);
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  await agent.locator('button[aria-controls="coding-agent-model-panel"]').click();
  await agent.locator('button[aria-controls="coding-agent-task-panel"]').click();
  await agent.locator('.coding-agent__settings > summary').click();
  await expect(agent.locator('#coding-agent-settings-model')).toBeVisible();
  await expect(agent.locator('#coding-agent-settings-model')).toHaveValue(model);
  await agent.locator('.coding-agent__composer').evaluate(el => { el.scrollTop = el.scrollHeight; });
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
        : { role: 'assistant', content: '', tool_calls: [call('list_project_files', {})] };
    await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
  });
  await page.goto('/#/agent');
  const agent = page.locator('.coding-agent');
  const input = page.getByLabel('작업 명령', { exact: true });
  const submitted = agent.getByLabel('제출한 작업');
  await input.fill('첫 번째 작업');
  await input.press('Control+Enter');
  await expect.poll(() => started).toEqual(['첫 번째 작업']);
  await expect(input).toHaveValue('');
  await expect(input).toBeEditable();
  await expect(submitted).toContainText('첫 번째 작업');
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
          : { role: 'assistant', content: '', tool_calls: [call('list_project_files', {})] };
      await route.fulfill({ json: { choices: [{ message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }] } });
    });
    await page.goto('/#/agent');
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
