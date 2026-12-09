import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { isFollowUpRequest, removeQuestionTurn } from '../src/features/chat/requestContext';

const model = 'Qwen3.8-27B-GGUF';
const complete = (content: string, finishReason = 'stop') =>
  `data: ${JSON.stringify({ id: 'continuation-test', choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`
  + `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: finishReason }] })}\n\n`
  + 'data: [DONE]\n\n';

async function setup(page: Page) {
  await page.addInitScript(() => localStorage.setItem('lemonade:mcp_enabled', 'false'));
  await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({ json: {
    status: 'ok', version: 'test', model_loaded: model,
    all_models_loaded: [{ model_name: model, type: 'llm', recipe: 'llamacpp', device: 'vulkan',
      recipe_options: { ctx_size: 8192 }, input_modalities: ['text'], output_modalities: ['text'] }],
  } }));
  await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({ json: { data: [{
    id: model, name: model, type: 'llm', recipe: 'llamacpp', labels: ['chat'],
    input_modalities: ['text'], output_modalities: ['text'],
  }] } }));
  await page.route(/\/api\/v1\/models\/[^/]+\/runtime(?:\?.*)?$/, route => route.fulfill({ json: { ctx_size: 8192 } }));
}

async function ask(page: Page) {
  await page.goto('/');
  await expect(page.locator('.composer__input')).toHaveAttribute('placeholder', /Message Qwen3/);
  await page.locator('.composer__input').fill('Explain the original question completely.');
  await page.locator('.composer__send').click();
}

test('question context boundaries handle explicit new topics and short follow-ups', () => {
  expect(isFollowUpRequest('새로운 질문: 이전 시대의 역사를 설명해줘')).toBe(false);
  expect(isFollowUpRequest('요약해줘')).toBe(true);
  expect(isFollowUpRequest('표로 정리해주세요')).toBe(true);
  expect(removeQuestionTurn([
    { role: 'user', content: 'Old topic' }, { role: 'assistant', content: 'Partial' },
    { role: 'user', content: 'Continue', isContinuation: true }, { role: 'assistant', content: 'Rest' },
    { role: 'user', content: 'New topic' }, { role: 'assistant', content: 'New answer' },
  ], 0)).toEqual([
    { role: 'user', content: 'New topic', startsNewContext: true }, { role: 'assistant', content: 'New answer' },
  ]);
});

test('a short normally terminated answer can be continued with a fresh budget', async ({ page }) => {
  await setup(page);
  const requests: Record<string, any>[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ contentType: 'text/event-stream', body: complete(requests.length === 1 ? '요인분석이란' : '여러 변수의 공통 요인을 찾는 방법입니다.') });
  });
  await ask(page);
  await page.getByRole('button', { name: '이어쓰기', exact: true }).click();
  await expect(page.locator('.message--assistant').last()).toContainText('여러 변수의 공통 요인');
  expect(requests).toHaveLength(2);
  const turns = requests[1].messages.filter((message: any) => message.role !== 'system');
  expect(turns).toHaveLength(1);
  expect(turns[0].content).toContain('요인분석이란');
  expect(turns[0].content).toContain('Explain the original question completely.');
  expect(requests[1].tools).toBeUndefined();
  expect(requests[1].enable_thinking).toBe(false);
  await expect(page.locator('.message--assistant').first()).toContainText('요인분석이란');
});

test('an interrupted stream preserves partial text and offers continuation after reload', async ({ page }) => {
  await setup(page);
  let requests = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests++;
    await route.fulfill({ contentType: 'text/event-stream', body: requests === 1
      ? `data: ${JSON.stringify({ choices: [{ delta: { content: 'Preserved partial answer' } }] })}\n\n`
      : complete('Recovered ending') });
  });
  await ask(page);
  await expect(page.locator('.message--assistant').last()).toContainText('Preserved partial answer');
  await expect(page.getByRole('region', { name: '이어쓰기 승인' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('status', { name: 'Connected', exact: true })).toBeVisible();
  await expect(page.locator('.message--assistant').last()).toContainText('Preserved partial answer');
  await page.getByRole('button', { name: '이어쓰기', exact: true }).click();
  await expect(page.locator('.message--assistant').last()).toContainText('Recovered ending');
  expect(requests).toBe(2);
});

test('question buttons copy, resend, edit, and delete the selected turn', async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async (text: string) => { (window as any).__copiedQuestion = text; },
  } }));
  const requests: Record<string, any>[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ contentType: 'text/event-stream', body: complete(`Answer ${requests.length}`) });
  });
  await ask(page);
  await expect(page.locator('.message--assistant').last()).toContainText('Answer 1');
  const first = page.locator('.message--user').first();
  await first.getByRole('button', { name: '질문복사', exact: true }).click();
  expect(await page.evaluate(() => (window as any).__copiedQuestion)).toBe('Explain the original question completely.');
  await first.getByRole('button', { name: '다시질문', exact: true }).click();
  await expect(page.locator('.message--assistant').last()).toContainText('Answer 2');
  await expect(page.locator('.message--user')).toHaveCount(2);
  expect(requests[1].messages.filter((message: any) => message.role !== 'system')).toEqual([{ role: 'user', content: 'Explain the original question completely.' }]);
  const last = page.locator('.message--user').last();
  await last.getByRole('button', { name: '질문편집', exact: true }).click();
  await last.getByRole('textbox', { name: '질문 편집', exact: true }).fill('Explain a different topic.');
  await last.getByRole('button', { name: 'Save & resend', exact: true }).click();
  await expect(page.locator('.message--assistant').last()).toContainText('Answer 3');
  expect(requests[2].messages.filter((message: any) => message.role !== 'system')).toEqual([{ role: 'user', content: 'Explain a different topic.' }]);
  await first.getByRole('button', { name: '질문지우기', exact: true }).click();
  await expect(page.locator('.message--user')).toHaveCount(1);
  await expect(page.locator('.message--assistant')).toHaveCount(1);
  await expect(page.locator('.message--user').first()).toContainText('Explain a different topic.');
  await expect(page.locator('.message--assistant').first()).toContainText('Answer 3');
  await expect(page.getByRole('listbox', { name: 'Conversations', exact: true }).getByRole('option', { selected: true })).toContainText('Explain a different topic.');
  await page.reload();
  await expect(page.getByRole('status', { name: 'Connected', exact: true })).toBeVisible();
  await expect(page.locator('.message--user')).toHaveCount(1);
  await page.locator('.composer__input').fill('더 설명해줘');
  await page.locator('.composer__send').click();
  await expect(page.locator('.message--assistant').last()).toContainText('Answer 4');
  expect(JSON.stringify(requests[3].messages)).not.toContain('original question');
});

test('a new question resets exhausted history and follow-ups retain only the new topic after reload', async ({ page }) => {
  await setup(page);
  const requests: Record<string, any>[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ contentType: 'text/event-stream', body: requests.length === 1
      ? complete('Old exhausted answer. '.repeat(1200), 'length') : complete('New topic answer.') });
  });
  await ask(page);
  await expect(page.getByRole('region', { name: '이어쓰기 승인' })).toBeVisible();
  await page.locator('.composer__input').fill('태양계의 행성을 설명해줘');
  await page.locator('.composer__send').click();
  await expect(page.locator('.message--assistant').last()).toContainText('New topic answer.');
  expect(requests).toHaveLength(2);
  expect(requests[1].messages.filter((message: any) => message.role !== 'system')).toEqual([{ role: 'user', content: '태양계의 행성을 설명해줘' }]);
  expect(requests[1].max_tokens).toBeGreaterThan(1000);
  await expect(page.getByText('생성 한도를 초기화해서 응답합니다.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '이어쓰기 승인' })).toHaveCount(0);
  await expect(page.locator('.message--assistant').first()).toContainText('Old exhausted answer.');
  await page.reload();
  await expect(page.locator('.composer__input')).toHaveAttribute('placeholder', /Message Qwen3/);
  await expect(page.getByRole('status', { name: 'Connected', exact: true })).toBeVisible();
  await page.locator('.composer__input').fill('방금 답변을 더 자세히 설명해줘');
  await page.locator('.composer__send').click();
  await expect.poll(() => requests.length).toBe(3);
  expect(requests[2].messages.filter((message: any) => message.role !== 'system')).toEqual([
    { role: 'user', content: '태양계의 행성을 설명해줘' },
    { role: 'assistant', content: 'New topic answer.' },
    { role: 'user', content: '방금 답변을 더 자세히 설명해줘' },
  ]);
});

test('an explicit follow-up keeps the previous request and answer', async ({ page }) => {
  await setup(page);
  const requests: Record<string, any>[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ contentType: 'text/event-stream', body: complete('Answer to keep.') });
  });
  await ask(page);
  await expect(page.locator('.message--assistant').last()).toContainText('Answer to keep.');
  await page.locator('.composer__input').fill('이어서 설명해줘');
  await page.locator('.composer__send').click();
  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1].messages.filter((message: any) => message.role !== 'system')).toEqual([
    { role: 'user', content: 'Explain the original question completely.' },
    { role: 'assistant', content: 'Answer to keep.' },
    { role: 'user', content: '이어서 설명해줘' },
  ]);
  await expect(page.getByText('생성 한도를 초기화해서 응답합니다.', { exact: true })).toHaveCount(0);
});

test('length limit waits for approval, sends edited continuation, and retains the original output', async ({ page }) => {
  await setup(page);
  const requests: Record<string, any>[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({ contentType: 'text/event-stream', body: requests.length === 1
      ? complete('The partial answer ends here.', 'length') : complete('The remaining explanation.') });
  });
  await ask(page);
  const panel = page.getByRole('region', { name: '이어쓰기 승인' });
  await expect(panel).toBeVisible();
  expect(requests).toHaveLength(1);
  const prompt = page.getByLabel('다음 프롬프트 (수정 가능)');
  await expect(prompt).toHaveValue(/Explain the original question completely\./);
  await expect(prompt).toHaveValue(/The partial answer ends here\./);
  await page.screenshot({ path: path.resolve(__dirname, '../../../../evidence/chat-continuation-approval.png'), fullPage: true });
  const edited = `${await prompt.inputValue()}\nUse short paragraphs.`;
  await prompt.fill(edited);
  await panel.getByRole('button', { name: '승인하고 이어쓰기', exact: true }).click();
  await expect(page.locator('.message--assistant').last()).toContainText('The remaining explanation.');
  expect(requests).toHaveLength(2);
  expect(requests[1].messages.filter((message: any) => message.role !== 'system')).toEqual([{ role: 'user', content: edited }]);
  expect(requests[1].tools).toBeUndefined();
  expect(requests[1].enable_thinking).toBe(false);
  await expect(page.locator('.message--assistant').first()).toContainText('The partial answer ends here.');
  await expect(page.locator('.message--user').first()).toContainText('Explain the original question completely.');
  await expect(panel).toHaveCount(0);
});

test('Auto continues through another generation limit until a completed answer', async ({ page }) => {
  await setup(page);
  const requests: Record<string, any>[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests.push(route.request().postDataJSON());
    const number = requests.length;
    await route.fulfill({ contentType: 'text/event-stream',
      body: complete(number === 3 ? 'Finished all sections.' : `Partial section ${number}.`, number < 3 ? 'length' : 'stop') });
  });
  await ask(page);
  await page.getByRole('button', { name: 'Auto — 자동 이어쓰기', exact: true }).click();
  await expect(page.locator('.message--assistant').last()).toContainText('Finished all sections.');
  expect(requests).toHaveLength(3);
  expect(JSON.stringify(requests[2].messages)).toContain('Partial section 2.');
  expect(requests[2].tools).toBeUndefined();
});

test('turning Auto off during a continuation waits for approval at the next limit', async ({ page }) => {
  await setup(page);
  let requests = 0;
  let releaseSecond!: () => void;
  const secondGate = new Promise<void>(resolve => { releaseSecond = resolve; });
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests++;
    if (requests === 2) await secondGate;
    await route.fulfill({ contentType: 'text/event-stream', body: complete(`Partial answer ${requests}.`, 'length') });
  });
  await ask(page);
  await page.getByRole('button', { name: 'Auto — 자동 이어쓰기', exact: true }).click();
  await expect.poll(() => requests).toBe(2);
  await page.getByRole('button', { name: 'Auto 끄기', exact: true }).click();
  releaseSecond();
  await expect(page.getByRole('region', { name: '이어쓰기 승인' })).toBeVisible();
  await expect(page.locator('.message--assistant').last()).toContainText('Partial answer 2.');
  expect(requests).toBe(2);
  await expect(page.getByRole('button', { name: 'Auto 끄기', exact: true })).toHaveCount(0);
});

test('cancel dismisses continuation without sending another request', async ({ page }) => {
  await setup(page);
  let requests = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests++;
    await route.fulfill({ contentType: 'text/event-stream', body: complete('Partial answer.', 'length') });
  });
  await ask(page);
  const panel = page.getByRole('region', { name: '이어쓰기 승인' });
  await panel.getByRole('button', { name: '취소', exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(requests).toBe(1);
  await expect(page.locator('.message--assistant').last()).toContainText('Partial answer.');
});

test('Max length reached backend error offers a continuation without a hidden retry', async ({ page }) => {
  await setup(page);
  let requests = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests++;
    await route.fulfill({ contentType: 'text/event-stream',
      body: `data: ${JSON.stringify({ error: { message: 'Max length reached!' } })}\n\n` });
  });
  await ask(page);
  await expect(page.getByRole('region', { name: '이어쓰기 승인' })).toBeVisible();
  await expect(page.getByLabel('다음 프롬프트 (수정 가능)')).toHaveValue(/Explain the original question completely\./);
  expect(requests).toBe(1);
});

test('generation settings show requested defaults and save edits across reload', async ({ page }) => {
  await setup(page);
  await page.goto('/');
  await expect(page.locator('.composer__input')).toHaveAttribute('placeholder', /Message Qwen3/);
  await page.getByRole('button', { name: 'Effective settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Effective settings', exact: true });
  await expect(dialog).toBeVisible();
  for (const [key, value] of Object.entries({ contextTokens: '8192', outputTokens: '0', temperature: '0.4', topP: '0.9', limitTimeSeconds: '0' })) {
    await expect(dialog.locator(`#chat-generation-${key}`)).toHaveValue(value);
  }
  await dialog.locator('#chat-generation-outputTokens').fill('4096');
  await dialog.locator('#chat-generation-limitTimeSeconds').fill('579');
  await dialog.getByRole('button', { name: '생성 설정 저장', exact: true }).click();
  await expect(dialog).toContainText('생성 설정을 저장했습니다.');
  await page.reload();
  await expect(page.locator('.composer__input')).toHaveAttribute('placeholder', /Message Qwen3/);
  await page.getByRole('button', { name: 'Effective settings', exact: true }).click();
  await expect(dialog.locator('#chat-generation-outputTokens')).toHaveValue('4096');
  await expect(dialog.locator('#chat-generation-limitTimeSeconds')).toHaveValue('579');
  await expect(dialog.locator('#chat-generation-contextTokens')).toHaveValue('8192');
  await expect(dialog.locator('#chat-generation-temperature')).toHaveValue('0.4');
  await expect(dialog.locator('#chat-generation-topP')).toHaveValue('0.9');
});
