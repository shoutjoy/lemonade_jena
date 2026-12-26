import { expect, test, type Page } from '@playwright/test';

const model = 'Qwen3.8-27B-GGUF';
const completion = (text: string) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`;

async function setup(page: Page) {
  await page.addInitScript(() => localStorage.setItem('lemonade:mcp_enabled', 'false'));
  const info = { model_name: model, id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'], input_modalities: ['text'], output_modalities: ['text'] };
  await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: { status: 'ok', model_loaded: model, all_models_loaded: [info] } }));
  await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [info] } }));
  await page.goto('/');
  await expect(page.locator('.composer__input')).toHaveAttribute('placeholder', /Message Qwen3/);
}

test('queues in order, cancels an item, and preserves the unsent draft', async ({ page }) => {
  let release!: () => void;
  let gate = new Promise<void>(resolve => { release = resolve; });
  const requests: any[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests.push(route.request().postDataJSON());
    await gate;
    await route.fulfill({ contentType: 'text/event-stream', body: completion(`Reply ${requests.length}`) });
  });
  await setup(page);
  const input = page.locator('.composer__input');
  await input.fill('First question');
  await input.press('Enter');
  await expect(page.getByRole('button', { name: 'Stop generating' })).toBeVisible();
  await expect(input).toBeEnabled();
  await input.fill('Follow up second');
  await input.press('Enter');
  await input.fill('Cancel this');
  await page.getByRole('button', { name: '대기열에 추가', exact: true }).click();
  await page.getByRole('button', { name: '대기 메시지 취소: Cancel this', exact: true }).click();
  await input.fill('Follow up third');
  await input.press('Enter');
  await input.fill('Unsent draft');
  await expect.poll(() => requests.length).toBe(1);
  await expect(page.locator('.composer__queue li')).toHaveCount(2);
  release();
  gate = Promise.resolve();
  await expect(page.locator('.message--assistant')).toHaveCount(3);
  await expect(page.locator('.composer__queue')).toHaveCount(0);
  await expect(input).toHaveValue('Unsent draft');
  await expect.poll(() => requests.length).toBe(3);
  const sent = requests.map(request => request.messages.filter((message: any) => message.role === 'user').at(-1).content);
  expect(sent).toEqual(['First question', 'Follow up second', 'Follow up third']);
  expect(JSON.stringify(requests[1].messages)).toContain('Reply 1');
});

test('leaves queued messages available after an error until explicitly resumed', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests++;
    if (requests === 1) {
      await gate;
      await route.fulfill({ status: 400, json: { error: { message: 'Test failure' } } });
    } else await route.fulfill({ contentType: 'text/event-stream', body: completion('Recovered') });
  });
  await setup(page);
  const input = page.locator('.composer__input');
  await input.fill('First question');
  await input.press('Enter');
  await expect(page.getByRole('button', { name: 'Stop generating' })).toBeVisible();
  await input.fill('Next question');
  await input.press('Enter');
  release();
  await expect(page.getByRole('button', { name: '대기열 계속 전송' })).toBeVisible();
  expect(requests).toBe(1);
  await page.getByRole('button', { name: '대기열 계속 전송' }).click();
  await expect(page.locator('.message--assistant').last()).toContainText('Recovered');
  await expect(page.locator('.composer__queue')).toHaveCount(0);
  expect(requests).toBe(2);
});


