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
  await dialog.getByLabel('API key · 현재 앱 세션', { exact: true }).fill('test-memory-key-do-not-persist');
  await dialog.getByLabel('컨텍스트 한도 · tokens', { exact: true }).fill('65536');
  await dialog.getByLabel('최대 출력 · tokens', { exact: true }).fill('4096');
  const id = await dialog.getByRole('combobox', { name: '편집할 연결', exact: true }).inputValue();
  for (const label of ['Chat · 컨텍스트 읽기·분석', 'Plan · 코드 분석·계획', 'Agent · 코딩·실행']) await dialog.getByRole('combobox', { name: label, exact: true }).selectOption(id);
  await dialog.getByRole('button', { name: '설정 저장·적용', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: '설정을 저장했습니다' })).toBeVisible();
  return dialog;
}

test('Cloud AI modal persists profiles, roles and context but keeps API keys in memory', async ({ page }, testInfo) => {
  await offlineServer(page);
  await page.goto('/');
  const dialog = await addGroq(page);
  await expect(dialog.getByLabel('API key · 현재 앱 세션')).toHaveAttribute('type', 'password');
  const persisted = await page.evaluate(() => localStorage.getItem('jena_cloud_ai_settings_v1'));
  expect(persisted).not.toContain('test-memory-key-do-not-persist');
  const config = JSON.parse(persisted!);
  expect(config.profiles[0]).toMatchObject({ provider: 'groq', contextTokens: 65536, maxOutputTokens: 4096 });
  expect(Object.values(config.roles)).toEqual([config.profiles[0].id, config.profiles[0].id, config.profiles[0].id]);
  await page.screenshot({ path: testInfo.outputPath('cloud-ai-settings.png'), fullPage: true });
  await dialog.getByRole('button', { name: '설정 닫기', exact: true }).click();
  await page.getByRole('button', { name: 'Cloud AI setting', exact: true }).first().click();
  await expect(dialog.getByLabel('API key · 현재 앱 세션')).toHaveValue('test-memory-key-do-not-persist');
  await page.reload();
  await page.getByRole('button', { name: 'Cloud AI setting', exact: true }).first().click();
  await expect(dialog.getByLabel('컨텍스트 한도 · tokens')).toHaveValue('65536');
  await expect(dialog.getByLabel('API key · 현재 앱 세션')).toHaveValue('');
});

test('Agent exposes Plan directly with the configured cloud planning model', async ({ page }, testInfo) => {
  await offlineServer(page);
  await page.goto('/#/agent');
  const dialog = await addGroq(page);
  await dialog.getByRole('button', { name: '설정 닫기', exact: true }).click();
  const agent = page.locator('.coding-agent');
  const plan = agent.getByRole('button', { name: 'Plan · 계획', exact: true });
  await expect(plan).toBeVisible();
  await plan.click();
  await expect(plan).toHaveAttribute('aria-pressed', 'true');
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

test('chat picker selects saved providers independently and switches back to local', async ({ page }) => {
  await offlineServer(page);
  await page.addInitScript(() => {
    const profile = { provider: 'custom', baseUrl: 'https://cloud.example.com/v1', model: 'shared-model', contextTokens: 32768, maxOutputTokens: 4096, temperature: 0.2, timeoutSeconds: 60 };
    localStorage.setItem('jena_cloud_ai_settings_v1', JSON.stringify({
      profiles: [{ ...profile, id: 'first', name: 'First provider' }, { ...profile, id: 'second', name: 'Second provider' }],
      roles: { chat: 'local', plan: 'first', agent: 'second' },
    }));
  });
  let requests = 0;
  await page.route('https://cloud.example.com/v1/chat/completions', async route => {
    requests++;
    expect(route.request().postDataJSON().model).toBe('shared-model');
    await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'Selected provider reply.' }, finish_reason: 'stop' }] } });
  });
  await page.goto('/');
  const picker = page.locator('.composer__model-button');
  await picker.click();
  await page.getByRole('option', { name: 'Cloud AI · First provider · shared-model', exact: true }).click();
  await expect(picker).toContainText('First provider');
  await picker.click();
  await page.locator('.composer__model-search input').fill('Second provider');
  await expect(page.getByRole('option', { name: 'Cloud AI · First provider · shared-model', exact: true })).toHaveCount(0);
  const second = page.getByRole('option', { name: 'Cloud AI · Second provider · shared-model', exact: true });
  await second.focus();
  await second.press('Enter');
  await expect(picker).toContainText('Second provider');
  await page.locator('.composer__input').fill('Hello from the selected provider');
  await page.locator('.composer__send').click();
  await expect(page.locator('.message--assistant').last()).toContainText('Selected provider reply.');
  expect(requests).toBe(1);
  await picker.click();
  await page.locator('.composer__model-results [data-row-id="Bonsai-8B-gguf"]').click();
  await expect(picker).toContainText('Bonsai-8B-gguf');
  const roles = await page.evaluate(() => JSON.parse(localStorage.getItem('jena_cloud_ai_settings_v1')!).roles);
  expect(roles).toEqual({ chat: 'local', plan: 'first', agent: 'second' });
});

