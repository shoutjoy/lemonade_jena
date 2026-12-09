const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../../..');
const evidence = path.join(root, '.test-work', 'native-smoke');
fs.mkdirSync(evidence, { recursive: true });
const profile = path.join(evidence, 'native-test-profile');
const executable = path.join(root, 'payload', 'app', 'lemonade-app.exe');
const fixture = {
  id: 'native-save-test', title: '한글 저장 검증', updatedAt: 1000, model: null,
  messages: [{ role: 'user', content: '히스토리 저장 테스트' },
    { role: 'assistant', content: '한글 답변\n\n```python\nprint("안녕")\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |' }],
};

(async () => {
  const child = spawn(executable, [], {
    cwd: path.dirname(executable), windowsHide: true, stdio: 'ignore',
    env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9227 --enable-automation' },
  });
  fs.writeFileSync(path.join(evidence, 'native-test-pid.txt'), String(child.pid));
  child.unref();
  let browser;
  for (let attempt = 0; attempt < 30; attempt++) {
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:9227'); break; }
    catch { await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  assert.ok(browser, 'Native WebView2 CDP endpoint did not start');
  const session = await browser.newBrowserCDPSession();
  const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
  assert.ok(args.some(arg => arg.toLowerCase().includes(profile.toLowerCase())), 'Refusing to seed a non-test profile');
  const context = browser.contexts()[0];
  const page = context.pages()[0];
  await page.waitForURL(/tauri\.localhost/, { timeout: 30000 });
  await page.waitForLoadState('domcontentloaded');
  await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
  await page.evaluate(fixture => {
    if (localStorage.getItem('lemonade:conversations')?.includes(fixture.id)) return;
    localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
    localStorage.setItem('lemonade:active_conversation', fixture.id);
    localStorage.setItem('lemonade:persist_conversations', 'true');
  }, fixture);
  await page.reload();
  const toolbar = page.getByRole('group', { name: 'Conversation actions' });
  await toolbar.waitFor();
  assert.equal(await toolbar.getByRole('checkbox', { name: 'Save chat history' }).isChecked(), true);
  await page.getByRole('listbox', { name: 'Conversations' })
    .getByRole('option', { name: /^한글 저장 검증,/ }).click();
  await page.locator('.thread').getByText(fixture.messages[0].content, { exact: true }).waitFor();
  await toolbar.getByRole('button', { name: 'Copy conversation', exact: true }).click();
  await toolbar.getByRole('status').filter({ hasText: 'Conversation copied' }).waitFor();
  await page.screenshot({ path: path.join(evidence, 'native-chat-save.png') });
  fs.writeFileSync(path.join(evidence, 'native-test-ready.json'), JSON.stringify({
    pid: child.pid, profile, executable, copied: true, historyRestored: true,
  }, null, 2));
  console.log('Native history restored and clipboard command succeeded; ready for Save dialog test.');
  if (process.argv.includes('--hold')) {
    if (!process.stdin.isTTY) throw new Error('--hold requires a terminal session');
    await new Promise(resolve => process.stdin.once('data', resolve));
  }
  await browser.close();
})().catch(error => { console.error(error); process.exit(1); });
