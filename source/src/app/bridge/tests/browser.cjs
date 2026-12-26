const { chromium } = require('../../node_modules/playwright');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../../..');
const exe = path.join(root, 'payload/bridge/LemonadeBridge.exe');
const extension = path.join(root, '.test-work/bridge/test-extension');
fs.cpSync(path.join(root, 'payload/bridge/browser-extension'), extension, { recursive: true });
const manifestPath = path.join(extension, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
// Equivalent to the user's toolbar click granting activeTab, limited to this local fixture.
manifest.host_permissions = ['http://127.0.0.1/*'];
fs.writeFileSync(manifestPath, JSON.stringify(manifest));
process.env.LEMONADE_BRIDGE_TEST_INSTANCE = 'browser-integration';
function rpc(request) {
  console.log('RPC', request.action, request.kind || request.sessionId || '');
  const p = spawnSync(exe, ['--rpc'], { input: JSON.stringify(request), encoding: 'utf8', timeout: 30000, windowsHide: true });
  if (p.error) throw p.error;
  const response = JSON.parse(p.stdout); if (!response.ok) throw new Error(`${response.code}: ${response.error}`); return response.result;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html;charset=utf-8'); res.end('<title>Bridge integration fixture</title><form onsubmit="event.preventDefault();window.submitted=true"><textarea id="plain">앞뒤</textarea><div id="rich" contenteditable="true" style="height:160px;border:1px solid">앞뒤</div><button>Submit</button></form>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let context;
  try {
    const profile = path.join(root, '.test-work/bridge/browser-profile');
    context = await chromium.launchPersistentContext(profile, { channel: process.env.BRIDGE_TEST_BROWSER || 'msedge', headless: true, args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--no-first-run'], env: { ...process.env } });
    console.log('browser launched');
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15000 });
    console.log('extension loaded', worker.url());
    const page = context.pages()[0] || await context.newPage(); await page.goto(`http://127.0.0.1:${server.address().port}`);
    // A real extension service worker injects the same explicitly requested helper as its popup.
    await worker.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }); });
    console.log('helper injected');
    page.setDefaultTimeout(15000);
    for (const kind of ['plain', 'rich']) {
      console.log('connecting', kind);
      await page.locator(`#${kind}`).click();
      await page.locator(`#${kind}`).evaluate((element, kind) => { if (kind === 'plain') element.setSelectionRange(1, 1); else { const r = document.createRange(); r.setStart(element.firstChild, 1); r.collapse(true); window.getSelection().removeAllRanges(); window.getSelection().addRange(r); } }, kind);
      await page.getByRole('button', { name: '이 입력 칸을 Lemonade에 연결' }).click();
      await page.getByRole('button', { name: '이 입력 칸을 Lemonade에 연결' }).filter({ hasText: '연결됨' }).waitFor();
      let target; for (let i = 0; i < 30; i++) { target = rpc({ action: 'discover', kind: 'web' }).targets.find(t => t.rich === (kind === 'rich')); if (target) break; await sleep(100); }
      if (!target) console.log('native diagnostics', await worker.evaluate(() => ({ nativeError, nativeReady, nativeInstance, connected: !!nativePort, targets: Array.from(targets.keys()) })));
      assert(target, `registered ${kind}`);
      const binding = rpc({ action: 'bind', kind: 'web', targetId: target.id });
      let session = rpc({ action: 'begin', bindingId: binding.id, mode: 'rich' });
      rpc({ action: 'update', sessionId: session.id, seq: 1, content: '**답변**', text: '답변\n두 줄' });
      const actual = await page.locator(`#${kind}`).evaluate(e => e.isContentEditable ? e.innerText : e.value);
      assert(actual.includes('답변\n두 줄'), `${kind} streamed newline`);
      assert(actual.startsWith('앞') && actual.endsWith('뒤'), `${kind} preserved surrounding text`);
      rpc({ action: 'finish', sessionId: session.id, seq: 1, content: '**답변**', text: '답변\n두 줄', html: '<html><body><h2>제목</h2><p><b>답변</b></p><table><tr><td>표1</td><td>표2</td></tr></table><script>window.bad=true</script></body></html>', blocks: [] });
      if (kind === 'rich') { assert.equal(await page.locator('#rich table').count(), 1); assert.equal(await page.locator('#rich b').count(), 1); assert.equal(await page.evaluate(() => window.bad), undefined); }
      session = rpc({ action: 'begin', bindingId: binding.id, mode: 'plain' });
      rpc({ action: 'finish', sessionId: session.id, seq: 1, content: '둘째', text: '둘째' });
      assert((await page.locator(`#${kind}`).evaluate(e => e.isContentEditable ? e.innerText : e.value)).includes('둘째'));
      session = rpc({ action: 'begin', bindingId: binding.id, mode: 'plain' });
      rpc({ action: 'update', sessionId: session.id, seq: 1, content: '부분', text: '부분' });
      if (kind === 'plain') await page.locator('#plain').fill('사용자 수정');
      else await page.locator('#rich [data-lemonade-output]').last().evaluate(e => e.textContent = '사용자 수정');
      assert.throws(() => rpc({ action: 'update', sessionId: session.id, seq: 2, content: '더하기', text: '더하기' }), /conflict/);
      rpc({ action: 'cancel', sessionId: session.id });
      console.log(`PASS browser ${kind}: native host, streaming, formatting, repeated binding, conflict`);
    }
    assert.equal(await page.evaluate(() => window.submitted), undefined);
    await page.goto('about:blank');
    console.log('PASS browser never submits form');
  } finally { if (context) { await Promise.race([context.close({ reason: 'Test finished' }), sleep(4000)]); } server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(e => { console.error(e); process.exitCode = 1; });
