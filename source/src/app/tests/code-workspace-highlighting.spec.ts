import { expect, test } from '@playwright/test';

for (const theme of ['dark', 'light']) {
  for (const sample of [
    { name: 'main.py', content: '# comment\ndef greet(name):\n    return "Hello"\n', token: '.hljs-title.function_' },
    { name: 'app.js', content: '// comment\nfunction greet(name) { return "Hello"; }\n', token: '.hljs-title.function_' },
    { name: 'index.html', content: '<!-- comment -->\n<div class="greeting">Hello</div>\n', token: '.hljs-name' },
  ]) {
    test(`${theme}: ${sample.name} keeps colors during editing and scrolling`, async ({ page }) => {
      await page.addInitScript(theme => {
        localStorage.setItem('lemonade_theme', theme);
        localStorage.setItem('lemonade:mcp_enabled', 'false');
      }, theme);
      await page.goto('/');
      await expect(page.getByRole('button', { name: '새 문서', exact: true })).toBeVisible();
      const content = sample.content + '\n'.repeat(100) + ' '.repeat(300) + 'end\n';
      await page.evaluate(file => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { files: [file] } })), { name: sample.name, content });
      const workspace = page.getByRole('region', { name: '코드 작업실', exact: true });
      await workspace.getByRole('button', { name: '편집', exact: true }).click();
      const editor = workspace.getByRole('textbox', { name: '코드 파일 내용', exact: true });
      await expect(editor).toHaveValue(content);
      const layer = workspace.locator('.code-workspace__highlight');
      await expect(layer.locator(sample.token).first()).toBeAttached();
      const colors = await layer.evaluate((node, selector) => ['code', selector, '.hljs-string', '.hljs-comment'].map(selector => getComputedStyle(node.querySelector(selector)!).color), sample.token);
      expect(new Set(colors).size).toBe(4);
      await editor.fill(content + sample.content);
      await expect(layer.locator('code')).toHaveText(content + sample.content + '\n');
      await editor.evaluate((node: HTMLTextAreaElement) => { node.scrollTop = 500; node.scrollLeft = 400; node.dispatchEvent(new Event('scroll')); });
      const scroll = await workspace.evaluate(node => {
        const editor = node.querySelector('textarea')!;
        const highlight = node.querySelector('.code-workspace__highlight')!;
        const numbers = node.querySelector('.code-workspace__numbers')!;
        return [editor.scrollTop, highlight.scrollTop, numbers.scrollTop, editor.scrollLeft, highlight.scrollLeft];
      });
      expect(scroll[0]).toBeGreaterThan(0);
      expect(scroll[3]).toBeGreaterThan(0);
      expect(scroll[1]).toBe(scroll[0]);
      expect(scroll[2]).toBe(scroll[0]);
      expect(scroll[4]).toBe(scroll[3]);
      await editor.fill(sample.content);
      await editor.press('Control+End');
      await editor.press('Tab');
      await expect(editor).toHaveValue(sample.content + '  ');
      await page.screenshot({ path: `test-results/syntax-${theme}-${sample.name}.png` });
    });
  }
}
