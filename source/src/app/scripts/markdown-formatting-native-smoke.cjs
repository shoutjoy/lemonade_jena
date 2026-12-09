const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const appRoot = path.resolve(__dirname, '..');
const root = path.resolve(appRoot, '../../..');
const executable = process.env.FORMATTING_APP_EXECUTABLE || path.join(appRoot, 'src-tauri/target/release/lemonade-app.exe');
const profile = path.join(root, 'evidence/markdown-formatting-test-profile');
fs.mkdirSync(path.dirname(profile), { recursive: true });
const fixture = {
  id: 'markdown-formatting-test', title: '볼드와 수식 표시 검증', updatedAt: Date.now(), model: null,
  messages: [{ role: 'user', content: '특수문자가 포함된 볼드와 여러 수식 표기를 보여줘.' }, { role: 'assistant', content: [
    '# 볼드와 수식 표시 검증',
    '**부모코칭(Parent Coaching)**이란, **"인용"**과 **[대괄호]**도 굵게 표시합니다.',
    String.raw`인라인: $x^2 + y^2$ / \(\frac{a}{b}\) / /(\sqrt{x}/)`,
    '$$\nx^2 + y^2 = z^2\n$$',
    String.raw`\[
\int_0^1 x^2\,dx = \frac{1}{3}
\]`,
    String.raw`문장 안에서도 \[E=mc^2\] 수식을 표시합니다.`,
    '/[a^2+b^2=c^2/]',
    '- `StudyTime (계수 $\\beta_1$)`: 다른 모든 조건이 일정할 때의 계수입니다.',
    '`$\\frac{a}{b}$` 및 `계수 \\(\\beta_1\\)`',
    '```text\n**코드(그대로)** $x$ \\(y\\)\n```',
    '<img src="invalid:" onerror="window.__formattingUnsafe=true">',
  ].join('\n\n') }],
};
(async () => {
  const child = spawn(executable, [], { cwd: path.dirname(executable), windowsHide: true, stdio: 'ignore', env: {
    ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9233 --enable-automation',
  } });
  let browser;
  try {
    for (let i = 0; i < 60; i++) {
      try { browser = await chromium.connectOverCDP('http://127.0.0.1:9233'); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(browser, 'Native test profile did not start');
    const session = await browser.newBrowserCDPSession();
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(args.some(arg => arg.toLowerCase().includes(profile.toLowerCase())), 'Refusing non-test profile');
    const page = browser.contexts()[0].pages()[0];
    await page.waitForURL(/tauri\.localhost/);
    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(fixture => {
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^볼드와 수식 표시 검증,/ }).click();
    const message = page.locator('.message--assistant .message__content');
    await message.locator('strong').first().waitFor();
    assert.deepEqual(await message.locator('strong').allTextContents(), ['부모코칭(Parent Coaching)', '"인용"', '[대괄호]']);
    assert.equal(await message.locator('.katex').count(), 10);
    assert.equal(await message.locator('.katex-display').count(), 4);
    assert.equal(await message.locator('.katex-error').count(), 0);
    assert.equal(await message.locator('.sqrt svg').getAttribute('preserveAspectRatio'), 'xMinYMin slice');
    assert.equal(await message.locator('pre code').textContent(), '**코드(그대로)** $x$ \\(y\\)\n');
    assert.equal(await message.locator('li .katex').count(), 1);
    assert.ok(!(await message.locator('li').textContent()).includes('$'));
    assert.equal(await message.locator('[onerror]').count(), 0);
    assert.equal(await page.evaluate(() => window.__formattingUnsafe), undefined);
    await page.getByRole('checkbox', { name: '웹검색 자동 참고', exact: true }).check();
    assert.equal(await page.getByText('질문을 전송하면 체크한 검색을 실행하고, 검색된 자료를 참고해 답변을 작성합니다.', { exact: true }).count(), 0);
    await page.screenshot({ path: path.join(root, 'evidence/markdown-formatting-native.png'), fullPage: true });
    console.log('Native app: bold punctuation, ten formulas including math inside code spans, fenced code literals and sanitized HTML passed.');
  } finally {
    if (browser) await browser.close();
    child.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
