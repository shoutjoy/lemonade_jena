import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lemonade:mcp_enabled', 'false'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Explorer', exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { files: [
    { name: 'multi.txt', content: 'apple apple\napple pineapple\n한글 한글\n' },
    { name: 'other.txt', content: 'apple untouched' },
  ] } })));
  await page.getByRole('tab', { name: 'multi.txt', exact: true }).click();
  await page.getByRole('button', { name: '편집', exact: true }).click();
});

test('selects whole words from a caret and mirrors typing, deletion, paste, undo and redo', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: '코드 파일 내용', exact: true });
  await expect(editor).toBeEnabled();
  await editor.evaluate((node: HTMLTextAreaElement) => { node.focus(); node.setSelectionRange(8, 8); });
  await editor.press('Control+Alt+k');
  await expect(page.locator('.code-workspace__multi-selections mark')).toHaveCount(3);
  await editor.press('b');
  await expect(editor).toHaveValue('b b\nb pineapple\n한글 한글\n');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('apple apple\napple pineapple\n한글 한글\n');
  await editor.press('Control+y');
  await expect(editor).toHaveValue('b b\nb pineapple\n한글 한글\n');
  await editor.evaluate((node: HTMLTextAreaElement) => { node.focus(); node.setSelectionRange(2, 2); });
  await editor.press('Control+Alt+k');
  await editor.press('c');
  await editor.press('d');
  await expect(editor).toHaveValue('cd cd\ncd pineapple\n한글 한글\n');
  await editor.press('Backspace');
  await expect(editor).toHaveValue('c c\nc pineapple\n한글 한글\n');
  await editor.press('Delete');
  await expect(editor).toHaveValue('cccpineapple\n한글 한글\n');
});

test('selected text matches literal substrings, supports multiline insertion and Esc exits', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: '코드 파일 내용', exact: true });
  await expect(editor).toBeEnabled();
  await editor.evaluate((node: HTMLTextAreaElement) => { node.focus(); node.setSelectionRange(0, 5); });
  await editor.press('Control+Alt+k');
  await expect(page.locator('.code-workspace__multi-selections mark')).toHaveCount(4);
  await page.keyboard.insertText('x\ny');
  await expect(editor).toHaveValue('x\ny x\ny\nx\ny pinex\ny\n한글 한글\n');
  await editor.press('Escape');
  await expect(page.locator('.code-workspace__multi-selections')).toHaveCount(0);
  await page.keyboard.insertText('!');
  await expect(editor).toHaveValue('x\ny! x\ny\nx\ny pinex\ny\n한글 한글\n');
});

test('Korean input composition commits to all selections', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: '코드 파일 내용', exact: true });
  await expect(editor).toBeEnabled();
  await editor.evaluate((node: HTMLTextAreaElement) => { node.focus(); const start = node.value.lastIndexOf('한글'); node.setSelectionRange(start, start + 2); });
  await editor.press('Control+Alt+k');
  await expect(page.locator('.code-workspace__multi-selections mark')).toHaveCount(2);
  await editor.dispatchEvent('compositionstart', { data: '' });
  await page.keyboard.insertText('수정');
  await editor.dispatchEvent('compositionend', { data: '수정' });
  await expect(editor).toHaveValue('apple apple\napple pineapple\n수정 수정\n');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('apple apple\napple pineapple\n한글 한글\n');
});

test('tab changes and mouse clicks leave other documents and selections independent', async ({ page }) => {
  const editor = page.getByRole('textbox', { name: '코드 파일 내용', exact: true });
  await expect(editor).toBeEnabled();
  await editor.evaluate((node: HTMLTextAreaElement) => { node.focus(); node.setSelectionRange(0, 5); });
  await page.getByRole('button', { name: '같은 항목 모두 선택 (Ctrl+Alt+K)', exact: true }).click();
  await expect(page.locator('.code-workspace__multi-selections mark')).toHaveCount(4);
  await editor.click();
  await expect(page.locator('.code-workspace__multi-selections')).toHaveCount(0);
  await editor.press('Control+Alt+k');
  await page.getByRole('tab', { name: 'other.txt', exact: true }).click();
  await page.getByRole('button', { name: '편집', exact: true }).click();
  await expect(editor).toHaveValue('apple untouched');
  await expect(page.locator('.code-workspace__multi-selections')).toHaveCount(0);
});


test('starts simultaneous editing from code view and supports Enter and Tab', async ({ page }) => {
  await page.getByRole('button', { name: '코드 보기', exact: true }).click();
  const source = page.locator('.code-workspace__source code');
  await source.evaluate(node => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const text = walker.nextNode()!;
    const range = document.createRange(); range.setStart(text, 6); range.setEnd(text, 11);
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    (node.parentElement as HTMLElement).focus();
  });
  await source.press('Control+Alt+k');
  const editor = page.getByRole('textbox', { name: '코드 파일 내용', exact: true });
  await expect(editor).toBeFocused();
  await expect(page.locator('.code-workspace__multi-selections mark')).toHaveCount(4);
  await editor.press('Enter');
  await editor.press('Tab');
  await expect(editor).toHaveValue('\n   \n  \n\n   pine\n  \n한글 한글\n');
});
