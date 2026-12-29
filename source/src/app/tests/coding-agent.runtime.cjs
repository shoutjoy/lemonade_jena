const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '../src/features/agent/codingAgent.ts'), 'utf8');
let replies, requests, files, events, approved, commands, commandExit, cloudRequests, toolRequests;
const cloudTransport = { async requestCloudCompletion(snapshot, messages, signal, tools, onStats) { cloudRequests.push(snapshot); return api.agentCompletion(snapshot.profile.model, messages, tools, signal, onStats); } };
const tool = (name, args, id = 'call-1') => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const assistant = (calls, content = '') => ({ message: { role: 'assistant', content, ...(calls ? { tool_calls: calls } : {}) }, finishReason: calls ? 'tool_calls' : 'stop' });
const host = {
  Channel: class {},
  async invoke(name) { commands.push(name); const exitCode = Array.isArray(commandExit) ? commandExit.shift() : commandExit; return { stdout: exitCode ? '' : 'passed', stderr: exitCode ? 'test failed' : '', exitCode, timedOut: false }; },
};
const api = { async agentReady() {}, async agentCompletion(model, messages, tools, signal, onStats, onAdjustment, requireTool) {
  toolRequests.push({ tools, requireTool });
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
const budgetModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/agent/contextBudget.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: budgetModule.exports, module: budgetModule, TextEncoder });
const conversationModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/agent/conversation.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: conversationModule.exports, module: conversationModule, TextEncoder });
const { conversationContext, summarizeAgentRun } = conversationModule.exports;
const streamModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/agent/streaming.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: streamModule.exports, module: streamModule });
const streamingModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/agent/streaming.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: streamingModule.exports, module: streamingModule, crypto: webcrypto, performance, TextDecoder });
const moduleObject = { exports: {} };
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
  module: moduleObject, exports: moduleObject.exports, crypto: webcrypto, DOMException,
  window: { __TAURI_INTERNALS__: {}, dispatchEvent() {} }, Event, CustomEvent: class extends Event {},
  require(name) {
    if (name === './streaming') return streamModule.exports;
    if (name === './streaming') return streamingModule.exports;
    if (name === './contextBudget') return budgetModule.exports;
    if (name === './conversation') return conversationModule.exports;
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
const { runCodingAgent, runCodingWorkflow, probeAgentModel } = moduleObject.exports;
function reset(next) { replies = next; requests = []; files = new Map([['app.js', 'old']]); events = []; approved = false; commands = []; commandExit = 0; cloudRequests = []; toolRequests = []; }
function options(controller = new AbortController()) { return { model: 'local', project: { id: '1', path: '/selected' }, task: 'change app', signal: controller.signal, onEvent: event => events.push(event), approveCommand: async () => approved, allowCommands: false }; }

(async () => {
  reset([
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'new' })]),
    assistant([tool('run_project_command', { command: 'node --check app.js' })]),
    assistant(null, 'saved; command declined'),
  ]);
  await runCodingAgent({ ...options(), allowCommands: true });
  assert.equal(files.get('app.js'), 'new');
  assert.equal(events.find(event => event.kind === 'change').before, 'old');
  assert.equal(events.find(event => event.kind === 'change').after, 'new');
  assert.equal(commands.length, 0, 'declined shell must never execute');
  assert.match(requests.at(-1).at(-1).content, /거절/);

  for (const decision of [false, true]) {
    reset([
      assistant([tool('read_project_file', { name: 'app.js' })]),
      assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'approved edit' })]),
      assistant(null, 'done'),
    ]);
    let asked = 0;
    const action = () => runCodingAgent({ ...options(), approveChange: async description => { asked++; assert.match(description, /app.js/); return decision; } });
    if (decision) await action();
    else await assert.rejects(action(), /거절/);
    assert.equal(asked, 1);
    assert.equal(files.get('app.js'), decision ? 'approved edit' : 'old');
  }

  reset([assistant([tool('write_project_files', { files: [{ name: 'app.js', content: 'bad', expectedContent: 'old' }] })]), ...Array.from({ length: 3 }, () => assistant(null, 'cannot edit'))]);
  await assert.rejects(runCodingAgent(options()), /실제 파일/);
  assert.equal(files.get('app.js'), 'old', 'unread files cannot be changed');
  assert.ok(events.some(event => event.kind === 'error'));

  reset([assistant([tool('run_project_command', { command: 'node --check app.js' })]), assistant(null, 'validated')]);
  approved = true;
  await runCodingAgent({ ...options(), allowCommands: true });
  assert.equal(commands.join(','), 'run_project_command');

  reset([
    assistant([tool('run_project_command', { command: 'node test.cjs' })]),
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'fixed' })]),
    ...Array.from({ length: 3 }, () => assistant(null, 'fixed; not retested')),
  ]);
  approved = true; commandExit = 1;
  await assert.rejects(runCodingAgent({ ...options(), allowCommands: true }), /검증이 완료되지/);
  assert.match(requests[3].at(-1).content, /test failed/);
  assert.equal(JSON.parse(requests[3].at(-1).content).exitCode, 1);
  assert.equal(files.get('app.js'), 'fixed', 'test failure must reach subsequent repair turns');

  reset([
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'validated edit' })]),
    assistant(null, 'premature completion'),
    assistant([tool('run_project_command', { command: 'node --check app.js' })]),
    assistant(null, 'validated'),
  ]);
  approved = true;
  await runCodingAgent({ ...options(), allowCommands: true });
  assert.equal(commands.length, 1);
  assert.ok(requests.some(messages => String(messages.at(-1).content).includes('latest changes have not been validated')), 'saved changes must trigger validation before completion');

  reset([
    assistant([tool('run_project_command', { command: 'node --check app.js' })]),
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'changed after test' })]),
    assistant(null, 'old test passed'),
    assistant([tool('run_project_command', { command: 'node --check app.js' })]),
    assistant(null, 'retested'),
  ]);
  approved = true;
  await runCodingAgent({ ...options(), allowCommands: true });
  assert.equal(commands.length, 2, 'a test before the last edit cannot validate the new revision');

  reset([
    assistant([tool('run_project_command', { command: 'node test.cjs' })]),
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'repair tested' })]),
    assistant([tool('run_project_command', { command: 'node test.cjs' })]),
    assistant(null, 'repaired and retested'),
  ]);
  approved = true; commandExit = [1, 0];
  await runCodingAgent({ ...options(), allowCommands: true });
  assert.equal(commands.length, 2, 'a failed test can complete only after successful validation of repaired code');

  reset([
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'still broken' })]),
    assistant([tool('run_project_command', { command: 'node test.cjs' })]),
    ...Array.from({ length: 3 }, () => assistant(null, 'claimed done despite failure')),
  ]);
  approved = true; commandExit = 1;
  await assert.rejects(runCodingAgent({ ...options(), allowCommands: true }), /검증이 완료되지/);
  assert.equal(files.get('app.js'), 'still broken', 'failed validation preserves the saved work while rejecting completion');

  reset([assistant([tool('run_project_command', { command: 'node test.cjs' })])]);
  const pendingAbort = new AbortController();
  const pendingOptions = { ...options(pendingAbort), allowCommands: true };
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

  reset([assistant([tool('run_project_command', { command: 'node test.cjs' })]), ...Array.from({ length: 3 }, () => assistant(null, 'not run'))]);
  approved = true;
  await assert.rejects(runCodingAgent({ ...options(), allowCommands: false }), /실제 파일/);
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

  reset(Array.from({ length: 3 }, () => assistant(null, 'I changed it')));
  await assert.rejects(runCodingAgent(options()), /실제 파일/);

  reset([
    assistant([tool('list_project_files', {})]),
    assistant(null, 'All done'), assistant(null, 'All done'), assistant(null, 'All done'),
  ]);
  await assert.rejects(runCodingAgent(options()), /실제 파일/);
  assert.equal(files.size, 1, 'listing files alone cannot count as implementation');

  reset([
    assistant(null, 'Here is code without a real tool'),
    assistant([tool('create_project_file', { name: 'src/main.py', content: 'print(42)' })]),
    assistant(null, 'saved source'),
  ]);
  await runCodingAgent({ ...options(), task: 'Python 앱을 만들어줘' });
  assert.equal(files.get('src/main.py'), 'print(42)');
  assert.equal(toolRequests[3].requireTool, true, 'recover premature final response with a required tool');
  assert.equal(toolRequests.at(-1).requireTool, false, 'allow final summary after actual source is saved');

  reset([
    assistant([tool('create_project_file', { name: 'requirements.txt', content: 'reportlab' })]),
    assistant([tool('run_project_command', { command: 'python --version' })]),
    assistant([tool('list_project_files', {})]),
    assistant([tool('list_project_files', {})]),
    assistant([tool('create_project_file', { name: 'main.py', content: 'print(42)' })]),
    assistant([tool('run_project_command', { command: 'python -m py_compile main.py' })]),
    assistant(null, 'source saved'),
  ]);
  approved = true;
  await runCodingAgent({ ...options(), allowCommands: true, task: 'PDF 변환 tkinter 앱을 만들어줘' });
  assert.equal(files.get('main.py'), 'print(42)');
  assert.equal(toolRequests[6].requireTool, true);
  assert.ok(toolRequests[6].tools.every(tool => /^(?:create_project_file|append_project_file|write_project_files|edit_project_file)$/.test(tool.function.name)), 'stop preparation loop by requiring implementation tools');

  reset([
    assistant([tool('create_project_file', { name: 'app.js', content: 'overwrite existing' })]),
    ...Array.from({ length: 3 }, () => assistant(null, 'claimed done')),
  ]);
  await assert.rejects(runCodingAgent(options()), /실제 파일/);
  assert.equal(files.get('app.js'), 'old', 'simplified create tool cannot overwrite an existing file');

  reset([
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'old' })]),
    ...Array.from({ length: 3 }, () => assistant(null, 'no-op claimed done')),
  ]);
  await assert.rejects(runCodingAgent(options()), /실제 파일/);


  reset([
    assistant([{ id: 'malformed', type: 'function', function: { name: 'create_project_file', arguments: '{invalid json' } }]),
    assistant([tool('create_project_file', { name: 'recovered.py', content: 'print(42)' })]),
    assistant(null, 'saved'),
  ]);
  await runCodingAgent({ ...options(), task: 'Python 파일 생성' });
  assert.equal(files.get('recovered.py'), 'print(42)');
  assert.ok(events.some(event => event.kind === 'error' && event.text.includes('JSON')));

  const truncated = new Error('output was truncated'); truncated.name = 'AgentOutputLimitError';
  reset([
    truncated,
    assistant([tool('create_project_file', { name: 'chunks/main.py', content: 'def main():\n' })]),
    assistant([tool('append_project_file', { name: 'chunks/main.py', content: '    print(42)\n' })]),
    assistant([tool('append_project_file', { name: 'chunks/main.py', content: '\nmain()\n' })]),
    assistant(null, 'saved'),
  ]);
  await runCodingAgent({ ...options(), task: 'Python 앱을 만들어줘' });
  assert.equal(files.get('chunks/main.py'), 'def main():\n    print(42)\n\nmain()\n');
  assert.equal(events.filter(event => event.kind === 'change').length, 3);
  assert.ok(requests.some(messages => messages.some(message => message.role === 'user' && String(message.content).includes('NONE of its tool calls ran'))));

  reset([
    assistant([tool('append_project_file', { name: 'app.js', content: 'unsafe append' })]),
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('append_project_file', { name: 'app.js', content: '\nverified append' })]),
    assistant(null, 'saved'),
  ]);
  await runCodingAgent(options());
  assert.equal(files.get('app.js'), 'old\nverified append');
  assert.ok(events.some(event => event.kind === 'error' && event.text.includes('먼저 읽거나 생성')));

  reset([
    assistant([tool('create_project_file', { name: 'app.R', content: 'shiny::runApp()' })]),
    assistant(null, 'saved'),
  ]);
  await runCodingAgent({ ...options(), task: 'R Shiny 앱 생성' });
  assert.equal(files.get('app.R'), 'shiny::runApp()');

  reset([
    assistant([tool('create_project_file', { name: 'duplicate.py', content: 'print(42)' }), tool('write_project_files', { files: [{ name: 'duplicate.py', content: 'print(42)', expectedContent: null }] }, 'duplicate')]),
    assistant(null, 'saved'),
  ]);
  let writeApprovals = 0;
  await runCodingAgent({ ...options(), task: 'Python 파일 생성', approveChange: async () => { writeApprovals++; return true; } });
  assert.equal(files.get('duplicate.py'), 'print(42)');
  assert.equal(writeApprovals, 1, 'identical duplicate creation does not repeat an approved write');
  assert.equal(events.filter(event => event.kind === 'change').length, 1);
  assert.equal(events.filter(event => event.kind === 'error').length, 0);

  reset(Array.from({ length: 4 }, () => assistant([tool('create_project_file', { name: 'not-written.py', content: 'print(42)' })])));
  const realWriter = project.writeProjectFiles;
  project.writeProjectFiles = async () => {};
  try { await assert.rejects(runCodingAgent(options()), /연속 4회/); }
  finally { project.writeProjectFiles = realWriter; }
  assert.equal(files.has('not-written.py'), false);
  assert.equal(events.filter(event => event.kind === 'change').length, 0, 'a successful host response without disk contents is not a saved file');

  reset([assistant([tool('append_project_file', { name: 'app.js', content: 'forbidden' })]), assistant(null, 'analysis only')]);
  await runCodingAgent({ ...options(), mode: 'plan' });
  assert.equal(files.get('app.js'), 'old', 'plan never exposes append writes');

  const refusedTruncation = new Error('output truncated before refusal'); refusedTruncation.name = 'AgentOutputLimitError';
  reset([refusedTruncation, assistant([tool('create_project_file', { name: 'declined.py', content: 'print(42)' })]), assistant(null, 'user declined')]);
  await assert.rejects(runCodingAgent({ ...options(), task: '앱 생성', approveChange: async () => false }), /거절/);
  assert.equal(files.has('declined.py'), false);
  assert.equal(toolRequests.at(-1).requireTool, false, 'a refused write stops forced creation after length recovery');

  reset([assistant(null, 'PLAN_ONLY')]);
  await runCodingWorkflow({ ...options(), mode: 'plan' });
  assert.equal(files.get('app.js'), 'old');
  assert.equal(requests.length, 3, 'plan only runs one phase');
  assert.equal(commands.length, 0);

  reset([
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'agent only' })]),
    assistant(null, 'done'),
  ]);
  await runCodingWorkflow({ ...options(), mode: 'edit' });
  assert.equal(files.get('app.js'), 'agent only');
  assert.ok(!events.some(event => event.text.includes('plan 실행 중')));

  reset([
    assistant(null, 'PLAN_FOR_AGENT'),
    assistant([tool('read_project_file', { name: 'app.js' })]),
    assistant([tool('edit_project_file', { name: 'app.js', oldText: 'old', newText: 'planned edit' })]),
    assistant(null, 'done'),
  ]);
  const originalCompletion = api.agentCompletion;
  api.agentCompletion = async (...args) => {
    const [, messages, tools] = args;
    if (requests.length >= 3 && tools[0]?.function.name === 'agent_capability_check') {
      requests.push(structuredClone(messages));
      return messages.length === 2
        ? assistant([tool('agent_capability_check', { challenge: messages[1].content })])
        : assistant(null, 'receipt: ' + JSON.parse(messages.at(-1).content).receipt);
    }
    return originalCompletion(...args);
  };
  try {
    await runCodingWorkflow({ ...options(), mode: 'edit', plan: { model: 'planner', cloud: null } });
  } finally { api.agentCompletion = originalCompletion; }
  assert.equal(files.get('app.js'), 'planned edit');
  assert.ok(requests.some(messages => messages.some(message => message.role === 'user' && message.content.includes('PLAN_FOR_AGENT'))), 'implementation receives the plan');
  assert.ok(toolRequests[2].tools.every(tool => !/write|edit|create|command/.test(tool.function.name)), 'plan has only read tools');

  reset([new Error('planning failed')]);
  await assert.rejects(runCodingWorkflow({ ...options(), mode: 'edit', plan: { model: 'planner', cloud: null } }), /planning failed/);
  assert.equal(files.get('app.js'), 'old');

  const history = {
    task: 'previous app request', status: 'done',
    events: [
      { kind: 'change', name: 'app.js', before: 'SOURCE_BEFORE_SECRET', after: 'SOURCE_AFTER_SECRET', text: 'saved' },
      { kind: 'tool', text: 'TOOL_OUTPUT_SECRET' },
      { kind: 'message', text: 'Login form implemented' },
    ],
  };
  const summary = summarizeAgentRun(history);
  const prior = conversationContext([summary]);
  assert.match(prior, /previous app request/);
  assert.match(prior, /Login form implemented/);
  assert.match(prior, /app\.js/);
  assert.doesNotMatch(prior, /SOURCE_BEFORE_SECRET|SOURCE_AFTER_SECRET|TOOL_OUTPUT_SECRET/, 'history summaries exclude raw file contents and command output');
  assert.equal(conversationContext([]), '');
  const largeSummary = summarizeAgentRun({ task: 't'.repeat(10000), status: 'done', events: Array.from({ length: 100 }, (_, index) => ({ kind: 'message', text: String(index) + 'x'.repeat(10000) })) });
  assert.equal(largeSummary.task.length, 1600);
  assert.ok(largeSummary.outcome.length <= 1800);
  const many = Array.from({ length: 20 }, (_, index) => ({ task: 'turn-' + index, status: 'done', outcome: '', files: [] }));
  const bounded = conversationContext(many);
  assert.doesNotMatch(bounded, /turn-13/);
  assert.match(bounded, /turn-14/);
  assert.match(bounded, /turn-19/);
  assert.ok(conversationContext(Array.from({ length: 20 }, () => largeSummary)).length <= 6400, 'prior context stays within its fixed budget plus instruction prefix');

  const koreanTurn = { task: '최신 요청 '.repeat(1000), outcome: '완료 결과 '.repeat(1000), status: 'done', files: Array.from({ length: 30 }, () => '경로'.repeat(100)) };
  const localContext = conversationContext([koreanTurn], 2400);
  assert.match(localContext, /최신 요청/, 'an oversized latest turn is reduced rather than silently discarded');
  const localPayload = localContext.slice(localContext.indexOf('\n[') + 1);
  assert.ok(new TextEncoder().encode(localPayload).length <= 2402, 'local context bounds UTF-8 bytes rather than character count');

  reset([assistant(null, 'read-only follow-up')]);
  await runCodingAgent({ ...options(), mode: 'plan', task: 'add dark theme next', conversation: [summary] });
  assert.match(requests[2][0].content, /Login form implemented/, 'follow-up requests receive prior project context');
  assert.match(requests[2][1].content, /add dark theme next/);
  assert.doesNotMatch(requests[0][0].content, /Login form implemented/, 'capability probes remain independent of project history');

  reset([
    assistant([tool('create_project_file', { name: 'main.py', content: 'print(42)' })]),
    assistant(null, 'saved source'),
  ]);
  files.clear();
  await runCodingAgent({ ...options(), task: 'Create a Python app' });
  const bootstrap = toolRequests[2];
  assert.equal(bootstrap.requireTool, true, 'empty app projects start with a real implementation tool');
  assert.ok(bootstrap.tools.every(tool => ['create_project_file', 'append_project_file', 'read_project_file', 'edit_project_file'].includes(tool.function.name)), 'skip redundant listing and environment preparation before the first source');
  assert.equal(files.get('main.py'), 'print(42)');
  assert.ok(toolRequests.at(-1).tools.some(tool => tool.function.name === 'list_project_files'), 'normal project tools return after the first source is saved');

  for (const mode of ['plan', 'review']) {
    reset([assistant(null, 'Read-only proposal for a new application')]);
    files.clear();
    await runCodingAgent({ ...options(), mode, task: 'Create a Python app' });
    assert.equal(toolRequests[2].requireTool, false, 'empty read-only projects must allow a plan without inventing file operations');
    assert.equal(files.size, 0);
  }

  reset([]);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(runCodingAgent(options(abort)), { name: 'AbortError' });
  assert.equal(requests.length, 0);

  reset([]);
  requests = [[], []]; replies = [assistant(null, 'printed tool JSON')];
  await assert.rejects(probeAgentModel('bad-model', new AbortController().signal), /구조화 도구 호출 검사에 실패/);
  reset([assistant([tool('run_project_command', { command: 'node test.cjs' })]), assistant(null, 'validated')]);
  let announce, release;
  const started = new Promise(resolve => { announce = resolve; });
  const commandGate = new Promise(resolve => { release = resolve; });
  const originalInvoke = host.invoke;
  host.invoke = async (name, args) => {
    commands.push(name);
    args.onOutput.onmessage({ stream: 'stdout', text: 'before process exit' });
    announce();
    await commandGate;
    return { stdout: 'before process exit\nafter process exit', stderr: '', exitCode: 0, timedOut: false };
  };
  approved = true;
  const streamedCommand = runCodingAgent({ ...options(), allowCommands: true });
  await started;
  assert.ok(events.some(event => event.kind === 'stream' && event.streamState === 'receiving' && /before process exit/.test(event.text)), 'native channel output is visible before invoke completes');
  release();
  await streamedCommand;
  host.invoke = originalInvoke;
  assert.ok(events.some(event => event.kind === 'stream' && event.streamState === 'received' && /after process exit/.test(event.text)));
  console.log('coding agent: model round-trip, edits, unread-file rejection, shell approval, cancellation, false-success rejection passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
