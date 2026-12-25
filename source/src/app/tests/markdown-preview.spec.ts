import { expect, test } from '@playwright/test';

for (const [theme, name] of [['dark', '문서.md'], ['light', '문서.MARKDOWN']]) {
  test(`${theme}: PV renders Markdown and preserves unsaved edits`, async ({ page }) => {
    await page.addInitScript(theme => {
      localStorage.setItem('lemonade_theme', theme);
      localStorage.setItem('lemonade:mcp_enabled', 'false');
    }, theme);
    await page.goto('/');
    await expect(page.getByRole('button', { name: '새 문서', exact: true })).toBeVisible();
    const content = '# 문서 제목\n\n**강조**\n\n- 목록 항목\n\n| 이름 | 값 |\n| --- | --- |\n| 테스트 | 42 |\n\n```js\nconst answer = 42;\n```\n\n<script>window.markdownExecuted = true</script>\n<img src="x" onerror="window.markdownExecuted = true">';
    await page.evaluate(file => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { files: [file] } })), { name, content });
    const workspace = page.getByRole('region', { name: '코드 작업실', exact: true });
    const pv = workspace.getByRole('button', { name: 'PV · Markdown 미리보기', exact: true });
    await pv.click();
    await expect(pv).toHaveAttribute('aria-pressed', 'true');
    const preview = workspace.getByRole('region', { name: `${name} Markdown 미리보기`, exact: true });
    await expect(preview.getByRole('heading', { name: '문서 제목' })).toBeVisible();
    await expect(preview.locator('strong')).toHaveText('강조');
    await expect(preview.locator('li')).toHaveText('목록 항목');
    await expect(preview.getByRole('cell', { name: '42', exact: true })).toBeVisible();
    await expect(preview.locator('pre code')).toHaveText('const answer = 42;\n');
    await expect(preview.locator('script, [onerror]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { markdownExecuted?: boolean }).markdownExecuted)).toBeUndefined();
    await workspace.getByRole('button', { name: '편집', exact: true }).click();
    const editor = workspace.getByRole('textbox', { name: '코드 파일 내용', exact: true });
    await expect(editor).toHaveValue(content);
    await editor.fill('# 저장 전 변경\n\n새 내용');
    await pv.click();
    await expect(preview.getByRole('heading', { name: '저장 전 변경' })).toBeVisible();
    await expect(workspace.locator('footer')).toContainText('저장하지 않은 변경');
    await workspace.getByRole('button', { name: '코드 보기', exact: true }).click();
    await expect(workspace.locator('.code-workspace__source code')).toHaveText('# 저장 전 변경\n\n새 내용');
    await workspace.getByRole('button', { name: '편집', exact: true }).click();
    await editor.fill('');
    await pv.click();
    await expect(preview).toContainText('빈 Markdown 문서입니다.');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('lemonade:open-code-workspace', { detail: { files: [{ name: 'notes.txt', content: 'plain text' }] } })));
    await expect(pv).toHaveCount(0);
    await expect(workspace.locator('.code-workspace__source code')).toHaveText('plain text');
  });
}
