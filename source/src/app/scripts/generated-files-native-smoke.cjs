const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '../../../..');
const evidence = path.join(root, '.test-work', 'generated-files');
fs.mkdirSync(evidence, { recursive: true });
const fixture = {
  id: 'generated-files-test', title: '다운로드 검증', updatedAt: 1000, model: null,
  messages: [{ role: 'user', content: '프로그램을 만들어 주세요' }, {
    role: 'assistant', content: '```python filename=src/main.py\nprint("안녕")\n```',
    toolCalls: [{ name: 'create_download', args: '', result: 'ready', status: 'done', generatedFiles: [{ name: 'README.md', content: '# 사용법\n테스트' }] }],
  }],
};

(async () => {
  const profile = path.join(evidence, 'profile');
  const executable = path.join(root, 'payload/app/lemonade-app.exe');
  const child = spawn(executable, [], { windowsHide: true, stdio: 'ignore', env: {
    ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9228 --enable-automation',
  } });
  let browser;
  try {
    for (let attempt = 0; attempt < 60; attempt++) {
      try { browser = await chromium.connectOverCDP('http://127.0.0.1:9228'); break; }
      catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(browser, 'Native test WebView2 did not start');
    const session = await browser.newBrowserCDPSession();
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(args.some(arg => arg.toLowerCase().includes(profile.toLowerCase())), 'Expected isolated profile');
    const page = browser.contexts()[0].pages()[0];
    await page.waitForURL(/tauri\.localhost/);
    await page.getByRole('group', { name: 'Conversation actions' }).waitFor();
    await page.evaluate(fixture => {
      localStorage.setItem('lemonade:conversations', JSON.stringify({ version: 3, conversations: [fixture] }));
      localStorage.setItem('lemonade:active_conversation', fixture.id);
      localStorage.setItem('lemonade:persist_conversations', 'true');
    }, fixture);
    await page.reload();
    await page.getByRole('listbox', { name: 'Conversations' }).getByRole('option', { name: /^다운로드 검증,/ }).click();
    await page.getByRole('button', { name: 'README.md 다운로드', exact: true }).waitFor();
    await page.getByRole('button', { name: 'src/main.py 다운로드', exact: true }).waitFor();
    await page.getByRole('button', { name: '코드·파일 ZIP 다운로드 (2)', exact: true }).waitFor();
    await page.getByRole('button', { name: '대화·개발 코드 ZIP 다운로드', exact: true }).waitFor();
    await page.screenshot({ path: path.join(evidence, 'native-downloads.png') });
    console.log('Native UI: restored generated file and individual/answer ZIP/conversation ZIP buttons passed. OS save dialog file write is not automated.');
  } finally {
    if (browser) await browser.close();
    child.kill();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
