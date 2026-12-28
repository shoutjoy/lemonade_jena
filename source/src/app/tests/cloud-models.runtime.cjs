const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');
const fixture = { exports: {} };
let respond, desktop = false;
const requests = [];
const context = {
  module: fixture, exports: fixture.exports, crypto: webcrypto, URL, AbortController, DOMException,
  setTimeout, clearTimeout, performance,
  window: {},
  require(name) {
    if (name === '@tauri-apps/api/core') return { invoke: async (command, args) => {
      assert.equal(command, 'cloud_ai_request');
      requests.push(args.request);
      return respond(args.request);
    } };
    return { agentPromptTokens: () => 10 };
  },
  fetch: async (url, options) => {
    requests.push({ url, ...options });
    return { ok: true, json: async () => respond({ url, ...options }) };
  },
};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/cloudAI/cloudAI.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, context);
const { createCloudProfile, listCloudModels, requestCloudCompletion } = fixture.exports;
(async () => {
  const profile = createCloudProfile('aistudio');
  assert.equal(profile.model, 'gemini-3.5-flash-lite');
  const snapshot = { profile, apiKey: 'test-only-key' };
  const signal = new AbortController().signal;
  for (desktop of [false, true]) {
    context.window.__TAURI_INTERNALS__ = desktop ? {} : undefined;
    requests.length = 0;
    respond = request => request.url.includes('after=') || request.after
      ? { data: [{ id: 'gemini-z' }, { id: 'gemini-a' }, { id: '' }, {}] }
      : { data: [{ id: 'gemini-z' }], has_more: true };
    assert.deepEqual(Array.from(await listCloudModels(snapshot, signal)), ['gemini-a', 'gemini-z']);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].url, profile.baseUrl + '/models');
    if (desktop) {
      assert.equal(requests[0].body, null);
      assert.equal(requests[1].after, 'gemini-z');
    } else {
      assert.equal(requests[0].method, 'GET');
      assert.equal(requests[0].body, undefined);
      assert.equal(requests[0].headers.Authorization, 'Bearer test-only-key');
      assert.ok(requests[1].url.endsWith('?after=gemini-z'));
    }
    respond = () => ({ data: [] });
    assert.equal((await listCloudModels(snapshot, signal)).length, 0);
    respond = () => ({ data: [{ id: 'loop' }], has_more: true });
    await assert.rejects(listCloudModels(snapshot, signal), /다음 페이지/);
    respond = () => ({ invalid: [] });
    await assert.rejects(listCloudModels(snapshot, signal), /올바른 모델 목록/);
    await assert.rejects(listCloudModels({ ...snapshot, apiKey: '' }, signal), /API 키/);
    const abort = new AbortController(); abort.abort();
    await assert.rejects(listCloudModels(snapshot, abort.signal), { name: 'AbortError' });
    requests.length = 0;
    respond = () => ({ choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] });
    const result = await requestCloudCompletion(snapshot, [{ role: 'user', content: 'test' }], signal);
    await requestCloudCompletion(snapshot, [{ role: 'user', content: 'test' }], signal, [{ type: 'function', function: { name: 'create_project_file' } }], undefined, false, undefined, true);
    const requiredBody = desktop ? requests.at(-1).body : JSON.parse(requests.at(-1).body);
    assert.equal(requiredBody.tool_choice, 'required');

    assert.equal(result.message.content, 'OK');
    assert.equal(requests[0].url, profile.baseUrl + '/chat/completions');
    const body = desktop ? requests[0].body : JSON.parse(requests[0].body);
    assert.equal(body.model, 'gemini-3.5-flash-lite');
  }
  context.window.__TAURI_INTERNALS__ = undefined;
  context.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'invalid test-only-key' } }) });
  await assert.rejects(listCloudModels(snapshot, signal), error => error.message.includes('401') && !error.message.includes(snapshot.apiKey));
  context.fetch = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'partial' }, finish_reason: 'length' }] }) });
  await assert.rejects(requestCloudCompletion(snapshot, [{ role: 'user', content: 'create a file' }], signal), error => error.name === 'AgentOutputLimitError');
  console.log('Cloud model discovery and completion transport passed (browser + desktop).');
})().catch(error => { console.error(error); process.exitCode = 1; });
