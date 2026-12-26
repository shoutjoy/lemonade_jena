import { expect, test, type Page } from '@playwright/test';

const model = 'Qwen3.8-27B-GGUF';
const tinyPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAFElEQVR4nGPUCNjCAANMDEgANwcAOxABNO6ch9MAAAAASUVORK5CYII=',
  'base64',
);

const event = (delta: Record<string, unknown>, finishReason: string | null = null) =>
  `data: ${JSON.stringify({ id: 'mock-vision', choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
const complete = (delta: Record<string, unknown>, finishReason = 'stop') =>
  event(delta) + event({}, finishReason) + 'data: [DONE]\n\n';

async function mockVisionModel(page: Page, toolsEnabled = false) {
  if (!toolsEnabled) {
    await page.addInitScript(() => localStorage.setItem('lemonade:mcp_enabled', 'false'));
  }
  await page.route(/\/api\/v1\/health(?:\?.*)?$/, route => route.fulfill({
    json: {
      status: 'ok', version: 'test', model_loaded: model,
      all_models_loaded: [{
        model_name: model, type: 'llm', recipe: 'llamacpp', device: 'vulkan',
        input_modalities: ['text', 'image'], output_modalities: ['text'],
      }],
    },
  }));
  await page.route(/\/api\/v1\/models(?:\?.*)?$/, route => route.fulfill({
    json: { data: [{
      id: model, name: model, type: 'llm', recipe: 'llamacpp',
      labels: ['chat', 'vision', 'tool-calling'],
      input_modalities: ['text', 'image'], output_modalities: ['text'],
    }] },
  }));
}

async function sendImage(page: Page) {
  await page.goto('/');
  await expect(page.locator('.composer__input')).toHaveAttribute('placeholder', /Message Qwen3\.8-27B-GGUF/);
  await page.locator('.composer input[type="file"]').setInputFiles({
    name: 'tiny.png', mimeType: 'image/png', buffer: tinyPng,
  });
  await expect(page.locator('.composer__image-thumb')).toHaveCount(1);
  await page.locator('.composer__input').fill('what do you see');
  await page.locator('.composer__send').click();
}

async function reloadConnected(page: Page) {
  await Promise.all([
    page.waitForResponse(response => response.url().includes('/api/v1/health') && response.ok()),
    page.reload(),
  ]);
}
async function followUp(page: Page) {
  const input = page.locator('.composer__input');
  await expect(input).toHaveAttribute('placeholder', /Message Qwen3/);
  await input.fill('Follow up');
  const response = page.waitForResponse(/\/api\/v1\/chat\/completions$/);
  await page.locator('.composer__send').click();
  return (await response).request().postDataJSON().messages as Array<{ role: string; content: unknown }>;
}

test('vision length termination is reported as an error, not a blank reply', async ({ page }) => {
  await mockVisionModel(page);
  let requests = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests++;
    await route.fulfill({
      status: 200, contentType: 'text/event-stream',
      body: complete({ reasoning_content: 'Analyzing the image...' }, 'length'),
    });
  });

  await sendImage(page);
  await expect(page.locator('.message--assistant').last()).toContainText('finish_reason=length');
  expect(requests).toBe(1);
});

test('reasoning-only completions cannot silently succeed without a finish reason', async ({ page }) => {
  await mockVisionModel(page);
  await page.route(/\/api\/v1\/chat\/completions$/, route => route.fulfill({
    status: 200, contentType: 'text/event-stream',
    body: event({ reasoning_content: '...' }) + 'data: [DONE]\n\n',
  }));

  await sendImage(page);
  await expect(page.locator('.message--assistant').last()).toContainText('no visible answer');
});

test('a reasoning-only stop preserves the reasoning and warning after reload', async ({ page }) => {
  await mockVisionModel(page, true);
  await page.route(/\/api\/v1\/chat\/completions$/, route => route.fulfill({
    contentType: 'text/event-stream',
    body: event({ reasoning_content: 'First reasoning chunk. ' })
      + complete({ reasoning_content: 'Second reasoning chunk.' }),
  }));

  await sendImage(page);
  const reply = page.locator('.message--assistant').last();
  await expect(reply.getByRole('alert')).toContainText('no visible answer');
  await expect(reply.locator('.message__thinking')).toContainText('First reasoning chunk. Second reasoning chunk.');
  await reloadConnected(page);
  await expect(reply.getByRole('alert')).toContainText('no visible answer');
  await expect(reply.locator('.message__thinking')).toContainText('First reasoning chunk. Second reasoning chunk.');
  await expect(reply.getByRole('button', { name: 'Branch conversation' })).toBeEnabled();
  const history = await followUp(page);
  expect(JSON.stringify(history)).not.toContain('First reasoning chunk.');
  expect(history).toContainEqual({ role: 'assistant', content: '' });
});

test('an empty stop still produces an error without a reasoning panel', async ({ page }) => {
  await mockVisionModel(page);
  await page.route(/\/api\/v1\/chat\/completions$/, route => route.fulfill({
    contentType: 'text/event-stream',
    body: complete({}),
  }));

  await sendImage(page);
  const reply = page.locator('.message--assistant.message--error').last();
  await expect(reply).toContainText('no visible answer');
  await expect(reply.locator('.message__thinking')).toHaveCount(0);
});

test('normal vision completions still work without a retry', async ({ page }) => {
  await mockVisionModel(page);
  await page.route(/\/api\/v1\/chat\/completions$/, route => route.fulfill({
    status: 200, contentType: 'text/event-stream',
    body: complete({ content: 'A screen beside a building.' }),
  }));

  await sendImage(page);
  await expect(page.locator('.message--assistant').last()).toContainText('A screen beside a building.');
});

test('an explicit DONE without a trailing newline still completes successfully', async ({ page }) => {
  await mockVisionModel(page);
  await page.route(/\/api\/v1\/chat\/completions$/, route => route.fulfill({
    status: 200, contentType: 'text/event-stream',
    body: event({ content: 'A complete answer.' }) + 'data: [DONE]',
  }));

  await sendImage(page);
  await expect(page.locator('.message--assistant').last()).toContainText('A complete answer.');
  await expect(page.locator('.message--error')).toHaveCount(0);
});

test('a stream without DONE is reported as an incomplete response', async ({ page }) => {
  await mockVisionModel(page);
  await page.route(/\/api\/v1\/chat\/completions$/, route => route.fulfill({
    status: 200, contentType: 'text/event-stream',
    body: event({ content: 'An unfinished reply.' }),
  }));

  await sendImage(page);
  await expect(page.locator('.message--assistant').last()).toContainText('ended before [DONE]');
});

test('a length-terminated partial answer and warning survive reload', async ({ page }) => {
  await mockVisionModel(page, true);
  let requests = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, route => {
    requests++;
    return route.fulfill({
      status: 200, contentType: 'text/event-stream',
      body: complete({ content: 'Partial text', reasoning_content: 'Partial reasoning' }, 'length'),
    });
  });

  await sendImage(page);
  const reply = page.locator('.message--assistant').last();
  for (const reload of [false, true]) {
    if (reload) await reloadConnected(page);
    await expect(reply.getByRole('alert')).toContainText('finish_reason=length');
    await expect(reply).toContainText('Partial text');
    await expect(reply.locator('.message__thinking')).toContainText('Partial reasoning');
  }
  expect(requests).toBe(1);
  await expect(reply.getByRole('button', { name: 'Branch conversation' })).toBeEnabled();
  const history = await followUp(page);
  expect(history).toContainEqual({ role: 'assistant', content: 'Partial text' });
  expect(JSON.stringify(history)).not.toContain('Partial reasoning');
});

test('tool-heavy vision chat retries once without tools and keeps the image', async ({ page }) => {
  await mockVisionModel(page, true);
  const requests: Record<string, any>[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    const body = route.request().postDataJSON() as Record<string, any>;
    requests.push(body);
    await route.fulfill({
      status: 200, contentType: 'text/event-stream',
      body: body.tools
        ? complete({}, 'length')
        : complete({ content: 'A display in front of a building.' }),
    });
  });

  await sendImage(page);
  await expect(page.locator('.message--assistant').last()).toContainText('A display in front of a building.');
  expect(requests).toHaveLength(2);
  expect(requests[0].tools.length).toBeGreaterThan(0);
  expect(requests[1].tools).toBeUndefined();
  expect(requests[1].messages).toHaveLength(1);
  expect(requests[1].messages[0]).toEqual(requests[0].messages.at(-1));
  expect(requests[1].messages[0].content.some((part: { type: string }) => part.type === 'image_url')).toBe(true);
  await expect(page.locator('.message--assistant')).toHaveCount(1);
});

test('a second empty exhausted response is a hard error without another retry', async ({ page }) => {
  await mockVisionModel(page, true);
  const requests: Record<string, unknown>[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200, contentType: 'text/event-stream',
      body: complete({}, 'length'),
    });
  });

  await sendImage(page);
  await expect(page.locator('.message--assistant').last()).toContainText('finish_reason=length');
  expect(requests).toHaveLength(2);
  expect(requests[0]).toHaveProperty('tools');
  expect(requests[1]).not.toHaveProperty('tools');
});

test('a successful reply with tools enabled is not retried', async ({ page }) => {
  await mockVisionModel(page, true);
  const requests: Record<string, unknown>[] = [];
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200, contentType: 'text/event-stream',
      body: complete({ content: 'Direct response with tools enabled.' }),
    });
  });

  await sendImage(page);
  await expect(page.locator('.message--assistant').last()).toContainText('Direct response with tools enabled.');
  expect(requests).toHaveLength(1);
  expect(requests[0]).toHaveProperty('tools');
});

test('a tools-enabled text completion reports exhaustion without a hidden retry', async ({ page }) => {
  await mockVisionModel(page, true);
  let requests = 0;
  await page.route(/\/api\/v1\/chat\/completions$/, route => {
    requests++;
    return route.fulfill({
      status: 200, contentType: 'text/event-stream',
      body: complete({ reasoning_content: 'No answer...' }, 'length'),
    });
  });

  await page.goto('/');
  await expect(page.locator('.composer__input')).toHaveAttribute('placeholder', /Message Qwen3\.8-27B-GGUF/);
  await page.locator('.composer__input').fill('Summarize this sentence.');
  await page.locator('.composer__send').click();
  await expect(page.locator('.message--assistant').last()).toContainText('finish_reason=length');
  expect(requests).toBe(1);
});

test('a completed tool result survives an empty length-limited follow-up', async ({ page }) => {
  await mockVisionModel(page, true);
  let requests = 0;
  const call = { index: 0, id: 'health-check', type: 'function', function: { name: 'get_server_health', arguments: '{}' } };
  await page.route(/\/api\/v1\/chat\/completions$/, async route => {
    requests++;
    const messages = route.request().postDataJSON().messages;
    if (requests === 2) {
      expect(messages).toContainEqual(expect.objectContaining({ role: 'tool', tool_call_id: call.id }));
    }
    await route.fulfill({
      contentType: 'text/event-stream',
      body: requests === 1 ? complete({ tool_calls: [call] }, 'tool_calls')
        : requests === 2 ? complete({}, 'length') : complete({ content: 'Follow-up answer' }),
    });
  });
  await sendImage(page);
  const reply = page.locator('.message--assistant').last();
  for (const reload of [false, true]) {
    if (reload) await reloadConnected(page);
    await expect(reply.getByRole('alert')).toContainText('finish_reason=length');
    await expect(reply).toContainText('Server: ok (test)');
    await expect(reply.getByRole('button', { name: 'Branch conversation' })).toBeEnabled();
  }
  expect(requests).toBe(2);
  const history = await followUp(page);
  expect(history).toContainEqual({ role: 'assistant', content: expect.stringContaining('Server: ok (test)') });
  expect(history.map(message => message.role)).not.toContain('tool');
  expect(requests).toBe(3);
});

test('an unfinished tool call alone is a hard error', async ({ page }) => {
  await mockVisionModel(page, true);
  await page.route(/\/api\/v1\/chat\/completions$/, route => route.fulfill({
    contentType: 'text/event-stream',
    body: complete({ tool_calls: [{ index: 0, id: 'unfinished', type: 'function',
      function: { name: 'get_server_health', arguments: '{' } }] }, 'length'),
  }));
  await page.goto('/');
  await expect(page.locator('.composer__input')).toHaveAttribute('placeholder', /Message Qwen3/);
  await page.locator('.composer__input').fill('Check health');
  await page.locator('.composer__send').click();
  const reply = page.locator('.message--assistant.message--error').last();
  await expect(reply).toContainText('finish_reason=length');
  await expect(reply.getByRole('button', { name: 'Branch conversation' })).toHaveCount(0);
  const history = await followUp(page);
  expect(history.map(message => message.role)).not.toContain('assistant');
  expect(history.map(message => message.role)).not.toContain('tool');
});


test('response statistics below the input distinguish reasoning from answer tokens', async ({ page }) => {
  await mockVisionModel(page);
  await page.route(/\/api\/v1\/chat\/completions$/, route => route.fulfill({
    contentType: 'text/event-stream',
    body: event({ reasoning_content: 'Thinking carefully.' })
      + event({ content: 'Here is the answer.' }, 'stop')
      + `data: ${JSON.stringify({ choices: [], usage: {
        prompt_tokens: 100, completion_tokens: 30,
        completion_tokens_details: { reasoning_tokens: 10 }, decoding_speed_tps: 12.5,
      } })}\n\n` + 'data: [DONE]\n\n',
  }));
  await sendImage(page);
  const stats = page.getByRole('group', { name: '응답 통계', exact: true });
  await expect(stats).toContainText('컨텍스트 130');
  await expect(stats).toContainText('추론 10 tok');
  await expect(stats).toContainText('답변 20 tok');
  await expect(stats).toContainText('속도 12.5 tok/s');
  const input = await page.locator('.composer__bar').boundingBox();
  const panel = await stats.boundingBox();
  expect(panel!.y).toBeGreaterThan(input!.y + input!.height);
  await page.screenshot({ path: 'test-results/response-stats.png' });
  await reloadConnected(page);
  await expect(stats).toContainText('추론 10 tok');
  await expect(stats).toContainText('답변 20 tok');
});


test('chat footer aligns with input and folds document tools next to writing style', async ({ page }) => {
  await mockVisionModel(page);
  await page.goto('/');
  await expect(page.locator('.composer__input')).toHaveAttribute('placeholder', /Message Qwen3/);
  await expect(page.locator('.composer .project-workspace')).toHaveCount(0);
  await expect(page.locator('.composer').getByText('코드 작업실 열기', { exact: true })).toHaveCount(0);
  const trigger = page.locator('.composer__document-trigger');
  const panel = page.getByRole('region', { name: '실시간 입력기 설정' });
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(panel).toHaveCount(0);
  const style = await page.getByRole('combobox', { name: '문체 설정', exact: true }).boundingBox();
  const button = await trigger.boundingBox();
  expect(button!.x).toBeGreaterThan(style!.x + style!.width);
  await trigger.click();
  await expect(panel).toBeVisible();
  await panel.locator('.composer__document-toggle').click();
  await panel.getByRole('combobox', { name: '문서 실시간 입력 위치' }).selectOption('append');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText('켜짐');
  await trigger.click();
  await expect(panel.getByRole('combobox', { name: '문서 실시간 입력 위치' })).toHaveValue('append');
  await page.locator('.composer__response-stats').click();
  await expect(panel).toHaveCount(0);
  for (const width of [1920, 1280, 740]) {
    await page.setViewportSize({ width, height: 900 });
    const input = await page.locator('.composer__bar').boundingBox();
    const stats = await page.locator('.composer__response-stats').boundingBox();
    expect(Math.abs(stats!.x - input!.x)).toBeLessThan(2);
    expect(Math.abs(stats!.width - input!.width)).toBeLessThan(2);
    await trigger.click();
    const bounds = await panel.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    await trigger.click();
  }
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.screenshot({ path: 'test-results/chat-footer-folded.png' });
});
