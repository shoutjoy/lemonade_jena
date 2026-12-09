import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const answer = '한글 답변\n\n```python\nprint("안녕")\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |';

test('history restores after reload; copy and Markdown export preserve the conversation', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(({ answer }) => {
    if (localStorage.getItem('export-test-seeded')) return;
    localStorage.setItem('export-test-seeded', 'true');
    localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [{
      id: 'export-test', title: '한글:대화', updatedAt: 1000, model: null,
      messages: [{ role: 'user', content: '질문입니다' }, { role: 'assistant', content: answer }],
    }] }));
    localStorage.setItem('lemonade:active_conversation', 'export-test');
  }, { answer });
  await page.goto('/');
  const toolbar = page.getByRole('group', { name: 'Conversation actions' });
  const history = toolbar.getByRole('checkbox', { name: 'Save chat history' });
  await expect(history).toBeChecked();
  await expect(page.locator('.thread').getByText('질문입니다', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('.thread').getByText('질문입니다', { exact: true })).toBeVisible();

  await toolbar.getByRole('button', { name: 'Copy conversation', exact: true }).click();
  await expect(toolbar.getByRole('status')).toHaveText('Conversation copied');
  const clipboard = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
  expect(clipboard).toContain(answer);

  const downloadPromise = page.waitForEvent('download');
  await toolbar.getByRole('button', { name: 'Save Markdown', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('한글_대화.md');
  const file = await download.path();
  expect(await readFile(file!, 'utf8')).toBe(clipboard);

  await history.uncheck();
  await page.reload();
  await expect(history).not.toBeChecked();
  await expect(page.locator('.thread').getByText('질문입니다', { exact: true })).toBeVisible();
  await history.check();
  await page.reload();
  await expect(history).toBeChecked();
});
