const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const storage = new Map();
const requests = [];
let response = { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'OK' } }], usage: { prompt_tokens: 20, completion_tokens: 2 } };
let status = 200;
let transientFailures = 0;
let fitCount = 0;
let estimatedInput = 200;
const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/cloudAI/cloudAI.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, {
  exports: exportsObject, crypto: webcrypto, URL, Event, DOMException, AbortController, performance, setTimeout, clearTimeout,
  localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  window: { dispatchEvent() {} },
  require(name) {
    if (name.includes('/agent/streaming')) return { createAgentStream() { return { consume() {}, interrupt() {}, finish() {} }; } };
    if (name.includes('contextBudget')) return { agentPromptTokens() { fitCount++; return estimatedInput; } };
    throw Error(name);
  },
  async fetch(url, options) {
    requests.push({ url, options, body: JSON.parse(options.body) });
    if (transientFailures > 0) {
      transientFailures--;
      return { ok: false, status: 503, async json() { return [{ error: { message: 'High demand: memory-key' } }]; } };
    }
    return { ok: status === 200, status, async json() { return response; } };
  },
});
const cloud = exportsObject;
const signal = new AbortController().signal;
const message = [{ role: 'user', content: 'Hello' }];
(async () => {
  assert.equal(cloud.captureCloudConfig('chat'), null);
  const profile = cloud.createCloudProfile('groq');
  const settings = { profiles: [{ ...profile, apiKey: 'must-never-persist' }], roles: { chat: profile.id, plan: 'local', agent: profile.id } };
  cloud.setCloudApiKey(profile.id, 'memory-key');
  cloud.saveCloudSettings(settings);
  assert.doesNotMatch([...storage.values()].join(''), /memory-key|must-never-persist|apiKey/);
  const snapshot = cloud.captureCloudConfig('chat');
  assert.equal(snapshot.apiKey, 'memory-key');
  cloud.setCloudApiKey(profile.id, 'updated-key');
  assert.equal(snapshot.apiKey, 'memory-key', 'queued jobs preserve captured credentials');
  profile.model = 'changed-after-snapshot';
  assert.notEqual(snapshot.profile.model, profile.model);
  let stats;
  await cloud.requestCloudCompletion(snapshot, message, signal, [], value => { stats = value; });
  assert.equal(requests[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer memory-key');
  assert.equal(requests[0].body.stream, false);
  assert.equal(stats.outputTokens, 2);
  assert.equal(fitCount, 1);
  estimatedInput = snapshot.profile.contextTokens;
  await assert.rejects(cloud.requestCloudCompletion(snapshot, message, signal), /컨텍스트를 초과/);
  assert.equal(requests.length, 1, 'oversized requests fail before reaching provider');
  estimatedInput = 200;
  await assert.rejects(cloud.requestCloudCompletion({ ...snapshot, apiKey: '' }, message, signal), /API 키/);
  assert.throws(() => cloud.saveCloudSettings({ ...settings, profiles: [{ ...profile, baseUrl: 'http://remote.test/v1' }] }), /HTTPS/);
  assert.throws(() => cloud.saveCloudSettings({ ...settings, profiles: [{ ...profile, baseUrl: 'https://api.test/v1?api_key=secret' }] }), /주소/);
  assert.throws(() => cloud.saveCloudSettings({ ...settings, profiles: [{ ...profile, maxOutputTokens: profile.contextTokens }] }), /최대 출력/);
  assert.throws(() => cloud.saveCloudSettings({ ...settings, profiles: [{ ...profile, timeoutSeconds: 601 }] }), /요청 대기/);
  const openai = cloud.createCloudProfile('openai');
  await cloud.requestCloudCompletion({ profile: openai, apiKey: 'openai-key' }, message, signal);
  assert.equal(requests.at(-1).body.max_completion_tokens, openai.maxOutputTokens);
  assert.equal(requests.at(-1).body.max_tokens, undefined);
  const aistudio = cloud.createCloudProfile('aistudio');
  await cloud.requestCloudCompletion({ profile: aistudio, apiKey: 'gemini-key' }, message, signal);
  assert.equal(requests.at(-1).url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(requests.at(-1).options.headers.Authorization, 'Bearer gemini-key');
  const exaone = cloud.createCloudProfile('exaone');
  const exaoneSnapshot = { profile: exaone, apiKey: 'exaone-key' };
  await cloud.requestCloudCompletion(exaoneSnapshot, message, signal);
  assert.equal(requests.at(-1).body.reasoning_effort, 'low');
  assert.deepEqual(requests.at(-1).body.chat_template_kwargs, { preserve_thinking: false });
  await assert.rejects(cloud.requestCloudCompletion(exaoneSnapshot, [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'https://image.test' } }] }], signal), /텍스트/);
  const tools = [{ type: 'function', function: { name: 'read_project_file' } }];
  response = { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read_project_file', arguments: '{}' } }] } }] };
  const toolResult = await cloud.requestCloudCompletion(snapshot, message, signal, tools);
  assert.equal(toolResult.message.tool_calls[0].id, 'call-1');
  assert.deepEqual(requests.at(-1).body.tools, tools);
  response = { choices: [{ finish_reason: 'length', message: { role: 'assistant', content: 'partial' } }] };
  await assert.rejects(cloud.requestCloudCompletion(snapshot, message, signal), /완료되지/);
  const partial = await cloud.requestCloudCompletion(snapshot, message, signal, [], undefined, true);
  assert.equal(partial.finishReason, 'length');
  response = { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '' } }] };
  await assert.rejects(cloud.requestCloudCompletion(snapshot, message, signal), /비어/);
  status = 401; response = { error: { message: 'bad memory-key' } };
  await assert.rejects(cloud.requestCloudCompletion(snapshot, message, signal), error => /401/.test(error.message) && !error.message.includes('memory-key'));
  status = 200;
  response = { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Recovered' } }] };
  transientFailures = 2;
  const beforeRetry = requests.length;
  assert.equal((await cloud.requestCloudCompletion(snapshot, message, signal)).message.content, 'Recovered');
  assert.equal(requests.length, beforeRetry + 3);
  transientFailures = 3;
  await assert.rejects(cloud.requestCloudCompletion(snapshot, message, signal), error => /혼잡/.test(error.message) && /High demand/.test(error.message) && !error.message.includes('memory-key'));
  transientFailures = 1;
  const cancelling = new AbortController();
  const cancelledRetry = cloud.requestCloudCompletion(snapshot, message, cancelling.signal);
  setTimeout(() => cancelling.abort(), 20);
  await assert.rejects(cancelledRetry, { name: 'AbortError' });
  const controller = new AbortController(); controller.abort();
  const count = requests.length;
  await assert.rejects(cloud.requestCloudCompletion(snapshot, message, controller.signal), error => error.name === 'AbortError');
  assert.equal(requests.length, count, 'cancelled request must not reach provider');
  const duplicates = ['empty1', 'empty2', 'keyed'].map(id => ({ ...exaone, id }));
  cloud.setCloudApiKey('keyed', 'fixture-exaone-key');
  cloud.saveCloudSettings({ profiles: duplicates, roles: { chat: 'keyed', plan: 'empty2', agent: 'empty1' } });
  const merged = cloud.loadCloudSettings();
  assert.equal(merged.profiles.length, 1);
  assert.equal(cloud.captureCloudConfig('chat').apiKey, 'fixture-exaone-key');
  assert.equal(merged.roles.chat, merged.roles.plan);
  assert.equal(merged.roles.plan, merged.roles.agent);
  cloud.setCloudApiKey('other-account', 'different-key');
  cloud.saveCloudSettings({ profiles: [...merged.profiles, { ...exaone, id: 'other-account' }], roles: merged.roles });
  assert.equal(cloud.loadCloudSettings().profiles.length, 2, 'distinct credentials must be preserved');
  cloud.saveCloudSettings({ profiles: [], roles: { chat: 'local', plan: 'local', agent: 'local' } });
  assert.equal(cloud.getCloudApiKey(snapshot.profile.id), '');
  console.log('cloud AI runtime tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
