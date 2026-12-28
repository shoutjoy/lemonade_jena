import { expect, test, type Page } from '@playwright/test';

async function offlineServer(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('lemonade:mcp_enabled', 'false');
    localStorage.setItem('lemonade_theme', 'dark');
  });
  await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ status: 503, json: { error: 'Local server offline' } }));
  await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [] } }));
}

async function addGroq(page: Page) {
  await page.getByRole('button', { name: 'Cloud AI setting', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Cloud AI setting', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('추가할 공급자').selectOption('groq');
  await dialog.getByRole('button', { name: '연결 추가', exact: true }).click();
  await dialog.getByLabel('연결 이름', { exact: true }).fill('Test Groq');
  await dialog.getByLabel('API key · 로컬 JSON 저장', { exact: true }).fill('test-memory-key-do-not-persist');
  await dialog.getByLabel('컨텍스트 한도 · tokens', { exact: true }).fill('65536');
  await dialog.getByLabel('최대 출력 · tokens', { exact: true }).fill('4096');
  const id = await dialog.getByRole('combobox', { name: '편집할 연결', exact: true }).inputValue();
  for (const label of ['Chat · 컨텍스트 읽기·분석', 'Plan · 코드 분석·계획', 'Agent · 코딩·실행']) await dialog.getByRole('combobox', { name: label, exact: true }).selectOption(id);
  await dialog.getByRole('button', { name: '설정 저장·적용', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '설정을 저장했습니다' })).toBeVisible();
  return dialog;
}

test('Desktop saves connected keys and settings to JSON and restores them before rendering', async ({ page }) => {
  await offlineServer(page);
  await page.addInitScript(() => {
    const host = window as unknown as Record<string, any>;
    host.__TAURI_INTERNALS__ = { invoke: async (command: string, args: any) => {
      if (command === 'load_cloud_ai_settings') return { path: 'C:\\Test\\cloud-ai.json', data: JSON.parse(sessionStorage.getItem('fixture-cloud-json') || 'null') };
      if (command === 'save_cloud_ai_settings') { sessionStorage.setItem('fixture-cloud-json', JSON.stringify(args.data)); return; }
      if (command === 'cloud_ai_request') return { data: [{ id: 'llama-3.3-70b-versatile' }] };
      return null;
    } };
    host.api = {
      isWebApp: false, getSettings: async () => ({}), saveSettings: async () => ({}), getPlatform: async () => 'win32',
      getServerBaseUrl: async () => 'http://localhost:8000/api/v1', getServerAPIKey: async () => '',
      getServerPort: async () => 8000, discoverServerPort: async () => 8000,
      getLocalMarketplaceUrl: async () => null, signalReady: () => {},
      onNavigate: () => () => {}, onMaximizeChange: () => () => {}, onSettingsUpdated: () => () => {},
      onConnectionSettingsUpdated: () => () => {}, onServerPortUpdated: () => () => {},
    };
  });
  await page.goto('/');
  const dialog = await addGroq(page);
  const groqKeyPage = dialog.getByRole('button', { name: 'Groq API 키 ↗', exact: true });
  await expect(groqKeyPage).toHaveClass(/cloud-ai-key-link--configured/);
  await expect(dialog.getByRole('button', { name: 'OpenAI API 키 ↗', exact: true })).not.toHaveClass(/cloud-ai-key-link--configured/);
  await dialog.getByLabel('API key · 로컬 JSON 저장').fill('desktop-auto-save-key');
  await expect(dialog.getByRole('status').filter({ hasText: '연결 확인 후' })).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('fixture-cloud-json')!));
  expect(saved.apiKeys[saved.settings.profiles[0].id]).toBe('desktop-auto-save-key');
  await page.reload();
  await page.getByRole('button', { name: 'Cloud AI setting', exact: true }).first().click();
  await expect(dialog.getByLabel('API key · 로컬 JSON 저장')).toHaveValue('desktop-auto-save-key');
  await expect(groqKeyPage).toHaveClass(/cloud-ai-key-link--configured/);
  await expect(dialog.getByLabel('컨텍스트 한도 · tokens')).toHaveValue('65536');
  await dialog.getByRole('button', { name: '저장된 키 지우기', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('fixture-cloud-json')!).apiKeys)).toEqual({});
  await expect(groqKeyPage).not.toHaveClass(/cloud-ai-key-link--configured/);
  await dialog.getByRole('button', { name: '연결 삭제', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('fixture-cloud-json')!).settings.profiles)).toEqual([]);
});

test('Browser mode persists profiles and roles while desktop JSON storage is unavailable', async ({ page }, testInfo) => {
  await offlineServer(page);
  await page.goto('/');
  const dialog = await addGroq(page);
  await expect(dialog.getByLabel('API key · 로컬 JSON 저장')).toHaveAttribute('type', 'password');
  const persisted = await page.evaluate(() => localStorage.getItem('jena_cloud_ai_settings_v1'));
  expect(persisted).not.toContain('test-memory-key-do-not-persist');
  const config = JSON.parse(persisted!);
  expect(config.profiles[0]).toMatchObject({ provider: 'groq', contextTokens: 65536, maxOutputTokens: 4096 });
  expect(Object.values(config.roles)).toEqual([config.profiles[0].id, config.profiles[0].id, config.profiles[0].id]);
  await page.screenshot({ path: testInfo.outputPath('cloud-ai-settings.png'), fullPage: true });
  await dialog.getByRole('button', { name: '설정 닫기', exact: true }).click();
  await page.getByRole('button', { name: 'Cloud AI setting', exact: true }).first().click();
  await expect(dialog.getByLabel('API key · 로컬 JSON 저장')).toHaveValue('test-memory-key-do-not-persist');
  await page.reload();
  await page.getByRole('button', { name: 'Cloud AI setting', exact: true }).first().click();
  await expect(dialog.getByLabel('컨텍스트 한도 · tokens')).toHaveValue('65536');
  await expect(dialog.getByLabel('API key · 로컬 JSON 저장')).toHaveValue('');
});

test('Agent exposes Plan directly with the configured cloud planning model', async ({ page }, testInfo) => {
  await offlineServer(page);
  await page.goto('/#/agent');
  const dialog = await addGroq(page);
  await dialog.getByRole('button', { name: '설정 닫기', exact: true }).click();
  const agent = page.locator('.coding-agent');
  const plan = agent.getByRole('checkbox', { name: 'plan', exact: true });
  await expect(plan).toBeVisible();
  await plan.click();
  await expect(plan).toBeChecked();
  await agent.getByRole('checkbox', { name: 'agent', exact: true }).uncheck();
  await expect(agent.locator('.coding-agent__connection')).toContainText('Test Groq');
  await expect(agent.locator('.coding-agent__connection')).toContainText('65,536');
  await expect(agent.getByLabel('현재 작업 범위')).toContainText('읽기 전용 계획');
  await page.screenshot({ path: testInfo.outputPath('cloud-ai-plan.png'), fullPage: true });
});

test('cloud chat sends and receives with the local server offline', async ({ page }) => {
  await offlineServer(page);
  const requests: unknown[] = [];
  await page.route('https://api.groq.com/openai/v1/chat/completions', async route => {
    expect(route.request().headers()['authorization']).toBe('Bearer test-memory-key-do-not-persist');
    requests.push(route.request().postDataJSON());
    await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'Cloud reply with local server offline.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 8 } } });
  });
  await page.goto('/');
  const dialog = await addGroq(page);
  await dialog.getByRole('button', { name: '설정 닫기', exact: true }).click();
  await expect(page.locator('.composer__input')).toBeEnabled();
  await page.locator('.composer__input').fill('Read this context and give a concise plan.');
  await expect(page.locator('.composer__send')).toBeEnabled();
  await page.locator('.composer__send').click();
  await expect(page.locator('.message--assistant').last()).toContainText('Cloud reply with local server offline.');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ model: 'llama-3.3-70b-versatile', max_tokens: 4096 });
});

test('EXAONE connection add is idempotent and streams a visible answer', async ({ page }) => {
  await offlineServer(page);
  await page.route('https://api.exaone.ai/v1/models', route => route.fulfill({ json: { data: [{ id: 'k-exaone_v2.5' }] } }));
  await page.route('https://api.exaone.ai/v1/chat/completions', async route => {
    expect(route.request().postDataJSON()).toMatchObject({ model: 'k-exaone_v2.5', stream: true, reasoning_effort: 'low' });
    await route.fulfill({ contentType: 'text/event-stream', body: [
      { choices: [{ index: 0, delta: { reasoning_content: '질문 확인 중' } }] },
      { choices: [{ index: 0, delta: { content: 'EXAONE 정상 응답입니다.' } }] },
      { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 6 } },
    ].map(chunk => `data: ${JSON.stringify(chunk)}\r\n\r\n`).join('') + 'data: [DONE]\r\n\r\n' });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Cloud AI setting', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Cloud AI setting', exact: true });
  await dialog.getByLabel('추가할 공급자').selectOption('exaone');
  await dialog.getByRole('button', { name: '연결 추가', exact: true }).click();
  await dialog.getByLabel('API key · 로컬 JSON 저장', { exact: true }).fill('fixture-exaone-key');
  await dialog.getByRole('button', { name: '연결 추가', exact: true }).click();
  await expect(dialog.getByLabel('API key · 로컬 JSON 저장', { exact: true })).toHaveValue('fixture-exaone-key');
  await expect(dialog.getByRole('combobox', { name: '편집할 연결', exact: true }).locator('option')).toHaveCount(1);
  const id = await dialog.getByRole('combobox', { name: '편집할 연결', exact: true }).inputValue();
  await dialog.getByRole('combobox', { name: 'Chat · 컨텍스트 읽기·분석', exact: true }).selectOption(id);
  await dialog.getByRole('button', { name: '설정 저장·적용', exact: true }).click();
  await dialog.getByRole('button', { name: '설정 닫기', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'AI 공급자', exact: true }).locator('option')).toHaveCount(2);
  await page.locator('.composer__input').fill('안녕하세요');
  await page.locator('.composer__send').click();
  await expect(page.locator('.message--assistant').last()).toContainText('EXAONE 정상 응답입니다.');
  await expect(page.locator('.composer__input')).toBeEnabled();
});

test('cloud chat recovers from transient overload and explains persistent overload', async ({ page }) => {
  await offlineServer(page);
  let requests = 0;
  let recover = true;
  await page.route('https://api.groq.com/openai/v1/models', route => route.fulfill({ json: { data: [] } }));
  await page.route('https://api.groq.com/openai/v1/chat/completions', async route => {
    requests++;
    if (!recover || requests < 3) return route.fulfill({ status: 503, json: [{ error: { message: 'This model is currently experiencing high demand.' } }] });
    return route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'Recovered reply.' }, finish_reason: 'stop' }] } });
  });
  await page.goto('/');
  const dialog = await addGroq(page);
  await dialog.getByRole('button', { name: '설정 닫기', exact: true }).click();
  await page.locator('.composer__input').fill('Test transient overload');
  await page.locator('.composer__send').click();
  await expect(page.locator('.message--assistant').last()).toContainText('Recovered reply.');
  expect(requests).toBe(3);
  recover = false;
  await page.locator('.composer__input').fill('Test persistent overload');
  await page.locator('.composer__send').click();
  await expect(page.locator('.message--assistant').last()).toContainText('일시적으로 혼잡');
  await expect(page.locator('.message--assistant').last()).toContainText('high demand');
  expect(requests).toBe(6);
  await expect(page.locator('.composer__input')).toBeEnabled();
});

test('chat separates provider and model selection and preserves other roles', async ({ page }, testInfo) => {
  await offlineServer(page);
  await page.addInitScript(() => {
    const profile = { provider: 'custom', baseUrl: 'https://cloud.example.com/v1', model: 'shared-model', contextTokens: 32768, maxOutputTokens: 4096, temperature: 0.2, timeoutSeconds: 60 };
    localStorage.setItem('jena_cloud_ai_settings_v1', JSON.stringify({
      profiles: [{ ...profile, id: 'first', name: 'First provider' }, { ...profile, id: 'second', name: 'Second provider' }],
      roles: { chat: 'local', plan: 'first', agent: 'second' },
    }));
  });
  await page.route('https://cloud.example.com/v1/models', route => route.fulfill({ json: { data: [{ id: 'shared-model' }, { id: 'another-model' }] } }));
  let requests = 0;
  await page.route('https://cloud.example.com/v1/chat/completions', async route => {
    requests++;
    expect(route.request().postDataJSON().model).toBe('another-model');
    await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'Selected provider reply.' }, finish_reason: 'stop' }] } });
  });
  await page.goto('/');
  const provider = page.getByRole('combobox', { name: 'AI 공급자', exact: true });
  await expect(provider).toHaveValue('local');
  await expect(page.getByRole('button', { name: '모델', exact: true })).toBeVisible();
  await provider.selectOption('first');
  const model = page.getByRole('combobox', { name: '모델', exact: true });
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue('shared-model');
  await provider.selectOption('second');
  await expect(model).toBeEnabled();
  await model.selectOption('another-model');
  await expect(provider).toHaveValue('second');
  await expect(model).toHaveValue('another-model');
  const profiles = await page.evaluate(() => JSON.parse(localStorage.getItem('jena_cloud_ai_settings_v1')!).profiles);
  expect(profiles[0].model).toBe('shared-model');
  expect(profiles[1].model).toBe('another-model');
  await page.screenshot({ path: testInfo.outputPath('chat-provider-model.png'), fullPage: true });
  await page.locator('.composer__input').fill('Hello from the selected provider');
  await page.locator('.composer__send').click();
  await expect(page.locator('.message--assistant').last()).toContainText('Selected provider reply.');
  expect(requests).toBe(1);
  await provider.selectOption('local');
  const picker = page.getByRole('button', { name: '모델', exact: true });
  await picker.click();
  await expect(page.locator('.composer__model-results')).not.toContainText('Second provider');
  await page.locator('.composer__model-results [data-row-id="Bonsai-8B-gguf"]').click();
  await expect(picker).toContainText('Bonsai-8B-gguf');
  const roles = await page.evaluate(() => JSON.parse(localStorage.getItem('jena_cloud_ai_settings_v1')!).roles);
  expect(roles).toEqual({ chat: 'local', plan: 'first', agent: 'second' });
});


test('chat keeps the saved model when provider discovery fails', async ({ page }) => {
  await offlineServer(page);
  await page.addInitScript(() => {
    localStorage.setItem('jena_cloud_ai_settings_v1', JSON.stringify({
      profiles: [{ id: 'saved', name: 'Saved provider', provider: 'custom', baseUrl: 'https://cloud.example.com/v1', model: 'saved-model', contextTokens: 32768, maxOutputTokens: 4096, temperature: 0.2, timeoutSeconds: 60 }],
      roles: { chat: 'saved', plan: 'local', agent: 'local' },
    }));
  });
  await page.route('https://cloud.example.com/v1/models', route => route.fulfill({ status: 503, json: {} }));
  await page.goto('/');
  await expect(page.getByRole('combobox', { name: '모델', exact: true })).toBeEnabled();
  await expect(page.getByRole('combobox', { name: '모델', exact: true })).toHaveValue('saved-model');
  await expect(page.getByRole('status').filter({ hasText: '저장된 모델을 사용합니다' })).toBeVisible();
});
