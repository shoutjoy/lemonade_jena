import { expect, test } from '@playwright/test';

test('AI Studio defaults and discovers all returned models after entering a key', async ({ page }) => {
  await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: { status: 'ok', version: 'test' } }));
  await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [] } }));
  let calls = 0;
  await page.route('https://generativelanguage.googleapis.com/v1beta/openai/models', route => {
    calls++;
    return route.fulfill({ json: { data: [{ id: 'gemini-3.5-flash-lite' }, { id: 'gemini-other' }, { id: 'gemini-other' }] } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Agent', exact: true }).click();
  await page.locator('button[aria-controls="coding-agent-model-panel"]').click();
  await page.getByRole('button', { name: '공급자 연결 설정', exact: true }).last().click();
  const dialog = page.getByRole('dialog', { name: 'Cloud AI setting' });
  await dialog.getByRole('button', { name: '연결 추가', exact: true }).click();
  const model = dialog.getByLabel('모델 ID', { exact: true });
  await expect(model).toHaveValue('gemini-3.5-flash-lite');
  await dialog.getByLabel('API key · 로컬 JSON 저장').fill('test-only-key');
  const models = dialog.getByRole('combobox', { name: '연결 가능한 모델' });
  await expect(models).toBeEnabled();
  await expect(models.locator('option')).toHaveCount(3);
  await models.selectOption('gemini-other');
  await expect(model).toHaveValue('gemini-other');
  await dialog.getByRole('button', { name: '연결·모델 목록 새로고침' }).click();
  await expect(models).toBeEnabled();
  await expect.poll(() => calls).toBe(2);
  await dialog.getByRole('button', { name: '설정 저장·적용' }).click();
  const saved = await page.evaluate(() => localStorage.getItem('jena_cloud_ai_settings_v1')!);
  expect(saved).toContain('gemini-other');
  expect(saved).not.toContain('test-only-key');
  await dialog.getByRole('button', { name: '저장된 키 지우기' }).click();
  await expect(models).toBeDisabled();
  await expect(models.locator('option')).toHaveCount(1);
});
