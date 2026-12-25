const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '../src/features/agent/codingAgent.ts'), 'utf8');
let replies, requests, files, events, approved, commands, commandExit, cloudRequests;
const cloudTransport = { async requestCloudCompletion(snapshot, messages, signal, tools, onStats) { cloudRequests.push(snapshot); return api.agentCompletion(snapshot.profile.model, messages, tools, signal, onStats); } };
const tool = (name, args, id = 'call-1') => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const assistant = (calls, content = '') => ({ message: { role: 'assistant', content, ...(calls ? { tool_calls: calls } : {}) }, finishReason: calls ? 'tool_calls' : 'stop' });
const host = {
  async invoke(name) { commands.push(name); return { stdout: commandExit ? '' : 'passed', stderr: commandExit ? 'test failed' : '', exitCode: commandExit, timedOut: false }; },
};
const api = { async agentCompletion(model, messages) {
  requests.push(structuredClone(messages));
  if (requests.length === 1) return assistant([tool('agent_capability_check', { challenge: messages[1].content })]);
  if (requests.length === 2) return assistant(null, 'receipt: ' + JSON.parse(messages.at(-1).content).receipt);
  const next = replies.shift();
  if (next instanceof Error) throw next;
  assert.ok(next, 'unexpected model request');
  return next;
} };
const project = {
  async listProjectFiles() { return { files: [...files.keys()], truncated: false }; },
  async readProjectFile(_, name) { if (!files.has(name)) throw Error('missing'); return files.get(name); },
  async writeProjectFiles(_, edits) {
    for (const edit of edits) {
      assert.equal(edit.expectedContent, files.get(edit.name) ?? null);
      files.set(edit.name, edit.content);
    }
  },
};
const names = ['read_project_file', 'list_project_files', 'write_project_files', 'edit_project_file'];
const runtime = { buildFileRuntime() { return {
  tools: names.map(name => ({ type: 'function', function: { name } })),
  async execute(call) { return { content: JSON.stringify(await project.listProjectFiles()) }; },
}; } };
let editorText = 'selected original';
const selectionApi = {
  async selectionText(selection) { return selection.text; },
  async compressSelection(text) { return { text }; },
  async codeSelectionPrompt(selection) { return '\nSelected source: ' + selection.text; },
  async replaceCodeSelection(selection, content, options = {}) {
    assert.equal(editorText, selection.text, 'stale editor selections must be rejected');
    if (options.action !== 'check') editorText = content;
  },
};
const selectionModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/tools/selectionAgent.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: selectionModule.exports, module: selectionModule, crypto: webcrypto, require: () => selectionApi });
const moduleObject = { exports: {} };
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
  module: moduleObject, exports: moduleObject.exports, crypto: webcrypto, DOMException,
  window: { __TAURI_INTERNALS__: {} },
  require(name) {
    if (name === '../../api') return { api };
    if (name.endsWith('/cloudAI/cloudAI')) return cloudTransport;
    if (name.endsWith('/projectWorkspace')) return project;
    if (name.endsWith('/fileTools')) return runtime;
    if (name.endsWith('/selectionAgent')) return selectionModule.exports;
    if (name.endsWith('/codeSelection')) return selectionApi;
    if (name.endsWith('/generatedFiles')) return { validateFiles: files => files };
    if (name === '@tauri-apps/api/core') return host;
    throw Error(name);
  },
});
const { runCodingAgent, probeAgentModel } = moduleObject.exports;
function reset(next) { replies = next; requests = []; files = new Map([['app.js', 'old']]); events = []; approved = false; commands = []; commandExit = 0; cloudRequests = []; }
function options(controller = new AbortController()) { return { model: 'local', project: { id: '1', path: '/selected' }, task: 'change app', signal: controller.signal, onEvent: event => events.push(event), approveCommand: async () => approved }; }

(async () => {
  reset([
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'new' })]),
    assistant([tool('run_project_command', { command: 'node --check app.js' })]),
    assistant(null, 'saved; command declined'),
  ]);
  await runCodingAgent(options());
  assert.equal(files.get('app.js'), 'new');
  assert.equal(events.find(event => event.kind === 'change').before, 'old');
  assert.equal(events.find(event => event.kind === 'change').after, 'new');
  assert.equal(commands.length, 0, 'declined shell must never execute');
  assert.match(requests.at(-1).at(-1).content, /거절/);

  reset([assistant([tool('write_project_files', { files: [{ name: 'app.js', content: 'bad', expectedContent: 'old' }] })]), assistant(null, 'cannot edit')]);
  await runCodingAgent(options());
  assert.equal(files.get('app.js'), 'old', 'unread files cannot be changed');
  assert.ok(events.some(event => event.kind === 'error'));

  reset([assistant([tool('run_project_command', { command: 'node --check app.js' })]), assistant(null, 'validated')]);
  approved = true;
  await runCodingAgent(options());
  assert.equal(commands.join(','), 'run_project_command');

  reset([
    assistant([tool('run_project_command', { command: 'node test.cjs' })]),
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'fixed' })]),
    assistant(null, 'fixed; not retested'),
  ]);
  approved = true; commandExit = 1;
  await runCodingAgent(options());
  assert.match(requests[3].at(-1).content, /test failed/);
  assert.equal(JSON.parse(requests[3].at(-1).content).exitCode, 1);
  assert.equal(files.get('app.js'), 'fixed', 'test failure must reach subsequent repair turns');

  reset([assistant([tool('run_project_command', { command: 'node test.cjs' })])]);
  const pendingAbort = new AbortController();
  const pendingOptions = options(pendingAbort);
  pendingOptions.approveCommand = async () => { pendingAbort.abort(); return true; };
  await assert.rejects(runCodingAgent(pendingOptions), { name: 'AbortError' });
  assert.equal(commands.length, 0, 'stop while approving must not launch a command');

  reset([
    assistant([tool('read_project_file', { name: 'other.js' })]),
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('write_project_files', { files: [{ name: 'other.js', content: 'bad', expectedContent: null }] })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'scoped' })]),
    assistant(null, 'saved target only'),
  ]);
  await runCodingAgent({ ...options(), targetFile: 'app.js' });
  assert.equal(files.get('app.js'), 'scoped');
  assert.equal(files.has('other.js'), false);
  assert.ok(events.some(event => event.kind === 'error' && event.text.includes('지정한 파일만')));

  for (const mode of ['review', 'plan']) {
    reset([
      assistant([tool('read_project_file', { name: 'app.js' })]),
      assistant([tool('write_project_files', { files: [{ name: 'app.js', content: 'bad', expectedContent: 'old' }] })]),
      assistant([tool('run_project_command', { command: 'node test.cjs' })]),
      assistant(null, 'analysis only'),
    ]);
    approved = true;
    await runCodingAgent({ ...options(), mode });
    assert.equal(files.get('app.js'), 'old');
    assert.equal(commands.length, 0, `${mode} must not execute shell commands`);
  }

  reset([assistant([tool('run_project_command', { command: 'node test.cjs' })]), assistant(null, 'not run')]);
  approved = true;
  await runCodingAgent({ ...options(), allowCommands: false });
  assert.equal(commands.length, 0);

  reset([assistant([tool('replace_selected_text', { replacement: 'edited selection' })]), assistant(null, 'review and save')]);
  editorText = 'selected original';
  const selection = { id: 'selection-1', name: 'local.txt', startLine: 2, endLine: 2, text: editorText };
  await runCodingAgent({ ...options(), project: null, selection });
  assert.equal(editorText, 'edited selection');
  assert.equal(files.get('app.js'), 'old', 'selection edits must not save unrelated disk files');
  assert.equal(events.find(event => event.kind === 'change').undoSelection.id, 'selection-1');

  reset([]);
  await assert.rejects(runCodingAgent({ ...options(), selection }), /stale editor selections/);
  assert.equal(requests.length, 0, 'expired selections must fail before inference');

  reset([assistant(null, 'selection review')]);
  editorText = 'selected original';
  await runCodingAgent({ ...options(), project: null, selection, mode: 'review' });
  assert.equal(editorText, 'selected original');

  reset([
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'cloud edit' })]),
    assistant(null, 'cloud saved'),
  ]);
  const cloud = { profile: { id: 'test', model: 'cloud-coder', contextTokens: 32768, maxOutputTokens: 4096 }, apiKey: 'memory-test' };
  await runCodingAgent({ ...options(), cloud });
  assert.equal(files.get('app.js'), 'cloud edit');
  assert.equal(cloudRequests.length, 5, 'capability probe and all coding turns use cloud snapshot');
  assert.ok(cloudRequests.every(snapshot => snapshot === cloud), 'job config stays captured through every turn');

  reset([assistant([tool('read_project_file', { name: 'app.js' })]), assistant(null, 'larger file analyzed')]);
  files.set('app.js', 'x'.repeat(15000));
  await runCodingAgent({ ...options(), mode: 'plan', cloud });
  assert.ok(!events.some(event => event.kind === 'error'), 'cloud context controls file read budget');

  reset([assistant(null, 'plan without file changes')]);
  await runCodingAgent({ ...options(), mode: 'plan', cloud });
  assert.equal(files.get('app.js'), 'old');
  assert.equal(commands.length, 0);
  assert.equal(cloudRequests.length, 3);

  reset([assistant(null, 'I changed it')]);
  await assert.rejects(runCodingAgent(options()), /실제 파일 작업은 수행되지/);

  reset([]);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(runCodingAgent(options(abort)), { name: 'AbortError' });
  assert.equal(requests.length, 0);

  reset([]);
  requests = [[], []]; replies = [assistant(null, 'printed tool JSON')];
  await assert.rejects(probeAgentModel('bad-model', new AbortController().signal), /구조화 도구 호출 검사에 실패/);
  console.log('coding agent: model round-trip, edits, unread-file rejection, shell approval, cancellation, false-success rejection passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
