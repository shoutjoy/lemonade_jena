const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const appRoot = path.resolve(__dirname, '..');
const root = path.resolve(appRoot, '../../..');
const executable = process.env.RESEARCH_APP_EXECUTABLE || path.join(appRoot, 'src-tauri/target/release/lemonade-app.exe');
const profile = path.join(root, 'evidence/research-test-profile');
fs.mkdirSync(path.dirname(profile), { recursive: true });
(async () => {
  const child = spawn(executable, [], { cwd: path.dirname(executable), windowsHide: true, stdio: 'ignore', env: { ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: profile, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9228 --enable-automation' } });
  let browser;
  try {
    for (let i = 0; i < 40; i++) {
      try { browser = await chromium.connectOverCDP('http://127.0.0.1:9228'); break; } catch { await new Promise(r => setTimeout(r, 500)); }
    }
    assert.ok(browser, 'Native test profile did not start');
    const session = await browser.newBrowserCDPSession();
    const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
    assert.ok(args.some(a => a.toLowerCase().includes(profile.toLowerCase())), 'Refusing non-test profile');
    const page = browser.contexts()[0].pages()[0];
    await page.waitForURL(/tauri\.localhost/);
    await page.getByRole('button', { name: '학술검색', exact: true }).waitFor();
    await page.getByRole('button', { name: '학술검색', exact: true }).click();
    await page.getByRole('textbox', { name: '검색어', exact: true }).fill('parenting coaching');
    await page.getByRole('combobox', { name: '학술 검색원' }).selectOption('crossref');
    await page.getByRole('button', { name: '검색', exact: true }).click();
    await page.locator('.research-search__results article').first().waitFor({ timeout: 35000 });
    const title = await page.locator('.research-search__results article strong').first().textContent();
    await page.locator('.research-search__results input[type=checkbox]').first().check();
    await page.screenshot({ path: path.join(root, 'evidence/research-academic.png') });
    await page.getByRole('button', { name: '선택한 1개를 질문에 첨부' }).click();
    const draft = await page.locator('textarea.composer__input').inputValue();
    assert.ok(draft.includes(title) && draft.includes('URL: https://doi.org/') && draft.includes('[검색 참고자료'));
    await page.getByRole('button', { name: '웹검색', exact: true }).click();
    await page.getByRole('textbox', { name: '검색어', exact: true }).fill('parent coaching research');
    await page.getByRole('button', { name: '검색', exact: true }).click();
    await page.locator('.research-search__results article').first().waitFor({ timeout: 35000 });
    await page.locator('.research-search__results input[type=checkbox]').first().check();
    await page.getByRole('button', { name: '선택한 1개를 질문에 첨부' }).click();
    assert.ok((await page.locator('textarea.composer__input').inputValue()).includes('검색 요약:'));
    const native = await page.evaluate(async () => {
      const results = {};
      for (const provider of ['openalex', 'arxiv']) {
        try { const body = await window.__TAURI_INTERNALS__.invoke('search_research', { provider, query: 'parenting' }); results[provider] = { ok: true, length: body.length }; }
        catch (error) { results[provider] = { ok: false, error: String(error) }; }
      }
      let blocked = false;
      try { await window.__TAURI_INTERNALS__.invoke('search_research', { provider: 'https://localhost', query: 'test' }); } catch { blocked = true; }
      return { results, unknownProviderBlocked: blocked };
    });
    assert.ok(native.unknownProviderBlocked);
    assert.ok(native.results.openalex.ok && native.results.arxiv.ok);
    fs.writeFileSync(path.join(root, 'evidence/research-test-results.json'), JSON.stringify({ academicAttachment: true, webAttachment: true, executable, ...native }, null, 2));
    console.log(JSON.stringify({ academicAttachment: true, webAttachment: true, ...native }));
  } finally { if (browser) await browser.close(); child.kill(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
