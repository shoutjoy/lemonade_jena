const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const directory = path.join(__dirname, '../src/features/chatHistory');
function moduleSource(name, requireFn, extra = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(directory, name + '.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, { exports, require: requireFn, console, ...extra });
  return exports;
}
const formatting = moduleSource('bridgeFormatting', require);
function fixture() {
  const calls = [], sessions = new Map(); let failed = false;
  const window = new EventTarget(); window.__TAURI_INTERNALS__ = {}; window.setTimeout = setTimeout; window.clearTimeout = clearTimeout;
  const api = moduleSource('documentBridge', name => name === './bridgeFormatting' ? formatting : { invoke: async (command, args) => {
    assert.equal(command, 'document_bridge_request'); const request = args.request; calls.push(request);
    if (request.action === 'begin') { const progress = { id: `s${sessions.size}`, bindingId: request.bindingId, state: 'streaming', seq: 0, characters: 0 }; sessions.set(progress.id, progress); return { ok: true, result: { ...progress } }; }
    if (request.action === 'status') return { ok: true, result: { bindings: [], sessions: [...sessions.values()].filter(item => !['complete', 'cancelled'].includes(item.state)).map(item => ({ ...item })) } };
    const progress = sessions.get(request.sessionId);
    await new Promise(resolve => setTimeout(resolve, 2));
    if (failed && request.action === 'update') return { ok: false, error: 'document conflict' };
    if (request.action === 'pause') progress.state = 'paused';
    if (request.action === 'resume') progress.state = 'streaming';
    if (request.action === 'cancel') progress.state = 'cancelled';
    if (request.action === 'update' || request.action === 'finish') { assert.equal(progress.state, 'streaming'); progress.seq = request.seq; progress.characters = request.text.length; if (request.action === 'finish') progress.state = 'complete'; }
    return { ok: true, result: { ...progress } };
  } }, { window, Event, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  return { api, calls, fail: () => { failed = true; } };
}
const tick = ms => new Promise(resolve => setTimeout(resolve, ms));
const binding = { id: 'binding', kind: 'txt', connected: true };
(async () => {
  const markdown = '# 제목\n\n**굵게** 문장\n\n1. 첫째\n2. 둘째\n\n|항목|값|\n|---|---|\n|가|나|\n\n```js\n  const x = 1;\n```';
  const output = formatting.bridgeFormatting(markdown, 'rich');
  assert(output.text.includes('제목') && !output.text.includes('**'));
  assert(output.text.includes('1. 첫째') && output.text.includes('2. 둘째'));
  assert(output.text.includes('항목\t값\n가\t나'));
  assert(output.blocks.some(block => block.runs?.some(run => run.bold)));
  assert(output.html.includes('<h1>') && output.html.includes('<table'));
  assert.equal(formatting.bridgeFormatting(markdown, 'md').text, markdown);
  assert(!formatting.bridgeFormatting('![a](https://example.com/x.png)<script>alert(1)</script>', 'rich').html.includes('<img'));
  console.log('PASS bridge formatting: headings, emphasis, lists, tables, code, raw MD');
  {
    const f = fixture(), s = await f.api.beginExternalOutput(binding, 'stream', 'plain');
    const first = s.update('한😀'), next = s.update('한😀글'); await s.finish('한😀글\n완료'); await Promise.all([first, next]);
    assert.equal(f.calls.filter(r => r.action === 'update').length, 1);
    assert.equal(f.calls.at(-1).action, 'finish'); assert.equal(f.calls.at(-1).content, '한😀글\n완료');
    await assert.rejects(s.update('late')); s.end();
    console.log('PASS bridge coalesces snapshots, completes Unicode, rejects late updates');
  }
  {
    const f = fixture(), s = await f.api.beginExternalOutput({ ...binding, kind: 'hwp' }, 'stream', 'rich');
    await s.update('# 모형'); await s.update('# 모형적합도\n\n**한글 강조'); await s.finish('# 모형적합도\n\n**한글 강조**');
    const updates = f.calls.filter(r => r.action === 'update');
    assert.equal(updates[0].text, '# 모형');
    assert.equal(updates[1].text, '# 모형적합도\n\n**한글 강조');
    assert(updates.every((r, i) => i === 0 || r.text.startsWith(updates[i - 1].text)));
    assert.equal(f.calls.at(-1).text, '# 모형적합도\n\n**한글 강조**');
    assert(f.calls.at(-1).html.includes('<strong>한글 강조</strong>'));
    console.log('PASS rich HWP streams raw prefix deltas and applies formatting exactly once at finish');
  }
  {
    const f = fixture(), s = await f.api.beginExternalOutput(binding, 'complete', 'rich'); await s.update('부분'); assert.equal(f.calls.length, 1); await s.finish('**완성**');
    assert.equal(f.calls.filter(r => r.action === 'update').length, 1); assert(f.calls.at(-1).html.includes('<strong>완성</strong>'));
    console.log('PASS bridge completed-only mode and final rich payload');
  }
  {
    const f = fixture(), s = await f.api.beginExternalOutput(binding, 'stream'); const first = s.update('부분');
    await f.api.controlBridgeSession(s.progress, 'pause'); const finish = s.finish('최종 답변'); await tick(230);
    assert.equal(f.calls.filter(r => r.action === 'update').length, 0);
    await f.api.controlBridgeSession(s.progress, 'resume'); await Promise.all([first, finish]);
    assert.equal(f.calls.at(-1).action, 'finish'); assert.equal(f.calls.at(-1).content, '최종 답변');
    console.log('PASS paused stream buffers model completion and finishes after resume');
  }
  {
    const f = fixture(), s = await f.api.beginExternalOutput(binding, 'stream'); const pending = s.update('부분'); const rejected = assert.rejects(pending, /중지/);
    await f.api.controlBridgeSession(s.progress, 'cancel'); await rejected; await tick(240);
    assert.equal(f.calls.filter(r => r.action === 'update').length, 0); await assert.rejects(s.finish('late'));
    console.log('PASS cancel drops queued output and rejects late completion');
  }
  {
    const f = fixture(), s = await f.api.beginExternalOutput(binding, 'stream');
    await s.update('진행 중');
    const recovered = await f.api.bridgeRequest({ action: 'begin', bindingId: 'restored-binding' });
    await f.api.stopExternalOutputs();
    await assert.rejects(s.update('늦은 토큰'));
    assert(f.calls.some(r => r.action === 'cancel' && r.sessionId === s.progress.id));
    assert(f.calls.some(r => r.action === 'cancel' && r.sessionId === recovered.id));
    assert.equal((await f.api.bridgeStatus()).sessions.length, 0);
    console.log('PASS global off stops both local and restored external sessions');
  }
  {
    const f = fixture(), s = await f.api.beginExternalOutput(binding, 'stream'); f.fail(); await assert.rejects(s.update('원문 **보존**'), /conflict/); await assert.rejects(s.finish('최종'));
    s.end(); await tick(20); assert.equal(f.calls.filter(r => r.action === 'update').length, 1);
    console.log('PASS conflict never automatically replays uncertain output');
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
