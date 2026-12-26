import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('lemonade:mcp_enabled', 'false');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { (window as any).copiedText = text; } } });
  });
  await page.goto('/');
  await page.locator('.composer__document-trigger').click();
  await expect(page.getByRole('button', { name: '새 문서', exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { files: [
    { name: 'main.py', content: '# 한글\nprint("hello")\n' },
    { name: 'src/nested.py', content: 'nested = True\n' },
  ] } })));
});

test('copies current unsaved content, selections, and only expanded Explorer entries', async ({ page }) => {
  const workspace = page.getByRole('region', { name: '코드 작업실', exact: true });
  await workspace.getByRole('tab', { name: 'main.py', exact: true }).click();
  await workspace.getByRole('button', { name: '편집', exact: true }).click();
  const editor = workspace.getByRole('textbox', { name: '코드 파일 내용', exact: true });
  const content = '# 수정한 한글\nprint("unsaved")\n';
  await editor.fill(content);
  await workspace.getByRole('button', { name: '전체 복사', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).copiedText)).toBe(content);
  await editor.evaluate((node: HTMLTextAreaElement) => { node.focus(); node.setSelectionRange(2, 8); });
  await workspace.getByRole('button', { name: '선택 복사', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).copiedText)).toBe(content.slice(2, 8));
  await workspace.getByRole('button', { name: '코드 보기', exact: true }).click();
  await workspace.locator('.code-workspace__source code').evaluate(node => {
    const range = document.createRange(); range.selectNodeContents(node);
    const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
  });
  await workspace.getByRole('button', { name: '선택 복사', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).copiedText)).toBe(content);
  await workspace.getByRole('button', { name: 'Explorer 목록 복사', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).copiedText)).toBe('src\nmain.py');
  await workspace.locator('nav summary').filter({ hasText: /^src$/ }).click();
  await workspace.getByRole('button', { name: 'Explorer 목록 복사', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).copiedText)).toBe('src\nsrc/nested.py\nmain.py');
});

test('Ctrl+wheel zooms document text, keeps editor layers aligned, and supports limits and reset', async ({ page }) => {
  const workspace = page.getByRole('region', { name: '코드 작업실', exact: true });
  const area = workspace.locator('.code-workspace__code-area');
  const fontSize = () => workspace.locator('.code-workspace__source').first().evaluate(node => getComputedStyle(node).fontSize);
  await expect.poll(fontSize).toBe('13px');
  await area.dispatchEvent('wheel', { deltaY: -100 });
  await expect.poll(fontSize).toBe('13px');
  await area.dispatchEvent('wheel', { deltaY: -100, ctrlKey: true });
  await expect.poll(fontSize).toBe('14.3px');
  await workspace.getByRole('button', { name: '편집', exact: true }).click();
  const editor = workspace.getByRole('textbox', { name: '코드 파일 내용', exact: true });
  const content = 'print("한글")\n'.repeat(150);
  await editor.fill(content);
  await editor.evaluate(node => { node.scrollTop = 500; node.scrollLeft = 0; node.dispatchEvent(new Event('scroll')); });
  await editor.dispatchEvent('wheel', { deltaY: -100, ctrlKey: true });
  const styles = await workspace.evaluate(node => ['.code-workspace__numbers', '.code-workspace__highlight', 'textarea'].map(selector => {
    const element = node.querySelector(selector)!;
    const style = getComputedStyle(element);
    return [style.fontSize, style.lineHeight, element.scrollTop];
  }));
  expect(styles[1]).toEqual(styles[0]);
  expect(styles[2]).toEqual(styles[0]);
  await expect(editor).toHaveValue(content);
  await area.evaluate(node => { for (let i = 0; i < 30; i++) node.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true })); });
  await expect(workspace.getByRole('button', { name: '문서 확대', exact: true })).toBeDisabled();
  await expect.poll(fontSize).toBe('39px');
  await area.evaluate(node => { for (let i = 0; i < 40; i++) node.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, bubbles: true, cancelable: true })); });
  await expect(workspace.getByRole('button', { name: '문서 축소', exact: true })).toBeDisabled();
  await workspace.getByRole('button', { name: '문서 배율 50%, 클릭하여 100%로 초기화', exact: true }).click();
  await expect.poll(fontSize).toBe('13px');
  await expect(editor).toHaveValue(content);
});
