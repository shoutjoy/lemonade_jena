import { expect, test, type Page } from '@playwright/test';

const model = 'Mock-Coder-GGUF';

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

async function nativeProject(page: Page) {
  await page.addInitScript(() => {
    const host = window as unknown as Record<string, any>;
    const files: Record<string, string> = {};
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
  });
}

test('Agent navigation explains browser limitation and requires a native project', async ({ page }) => {
  await mockModel(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(page).toHaveURL(/#\/agent$/);
  await expect(page.getByRole('heading', { name: '코딩 에이전트', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Lemonade 데스크톱 앱');
  await expect(page.getByRole('button', { name: '작업 실행', exact: true })).toBeDisabled();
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
  await expect(agent.getByRole('heading', { name: '코딩 에이전트', exact: true })).toBeVisible();
  await page.getByLabel('작업 모델', { exact: true }).selectOption(model);
  await agent.getByRole('button', { name: '모델 도구 호출 검사', exact: true }).click();
  await expect(agent.getByRole('status')).toContainText('검사 통과');
  await page.getByLabel('작업 지시', { exact: true }).fill('파일을 만들고 테스트해줘');
  await agent.getByRole('button', { name: '작업 실행', exact: true }).click();
  const approval = page.locator('.coding-agent__approval');
  await expect(approval).toBeVisible();
  await expect(approval).toContainText('프로젝트 밖');
  await expect(page.getByRole('button', { name: 'Chat', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual([]);
  await approval.getByRole('button', { name: '이 명령 실행', exact: true }).click();
  await expect(agent.getByRole('button', { name: '작업 실행', exact: true })).toBeEnabled();
  await expect(agent.locator('.coding-agent__timeline')).toContainText('승인한 테스트 명령 성공');
  expect(await page.evaluate(() => (window as any).__agentWrittenFiles['hello.txt'])).toBe('hello agent\n');
  expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual(['Write-Output test']);
  await agent.locator('.coding-agent__changes summary').click();
  await expect(agent.locator('.coding-agent__diff')).toContainText('hello agent');
  await page.screenshot({ path: testInfo.outputPath('coding-agent-complete.png'), fullPage: true });

  await page.getByLabel('작업 지시', { exact: true }).fill('중지 동작을 확인해줘');
  await agent.getByRole('button', { name: '작업 실행', exact: true }).click();
  await expect(approval).toBeVisible();
  await agent.getByRole('button', { name: '중지', exact: true }).click();
  await expect(approval).toHaveCount(0);
  await expect(agent.getByRole('button', { name: '작업 실행', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => (window as any).__agentExecutedCommands)).toEqual(['Write-Output test']);
});
