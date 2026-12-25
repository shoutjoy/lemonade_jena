const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
let slots = [], cursor = 0;
const react = {
  useState(value) { const i = cursor++; if (!(i in slots)) slots[i] = typeof value === 'function' ? value() : value; return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
  useRef(value) { const i = cursor++; return slots[i] ||= { current: value }; },
  useCallback: fn => fn, useEffect() {},
};
const base = path.resolve(__dirname, '../src');
const calls = [];
let respond;
const cloud = { requestCloudCompletion: async (...args) => { calls.push(args); return respond(...args); } };
const stubs = {
  react,
  '../api': { chatCompletion() { assert.fail('cloud chat must not request local completion'); } },
  '../features/cloudAI/cloudAI': cloud,
  '../features/chat/writingStyle': { loadWritingStyle: () => ({}), withWritingStyle: messages => messages },
  '../features/chat/continuation': { isGenerationLimit: () => false },
  '../features/images/directImageAnalysis': { directImageFollowupContent: async guidance => guidance },
};
function load(relative) {
  const filename = path.join(base, relative);
  const module = { exports: {} };
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true } });
  new Function('module', 'exports', 'require', compiled.outputText)(module, module.exports, request => {
    if (stubs[request]) return stubs[request];
    if (request === './toolLoopDetector') return load('hooks/toolLoopDetector.ts');
    if (request === '../features/chat/contextUsage') return load('features/chat/contextUsage.ts');
    throw Error(request);
  });
  return module.exports;
}
const oldWindow = global.window;
global.window = { setTimeout, clearTimeout };
const { useChatStreaming } = load('hooks/useChatStreaming.ts');
const snapshot = { profile: { id: 'profile', model: 'remote', contextTokens: 32768 }, apiKey: 'test-memory-key' };
const message = content => ({ message: { role: 'assistant', content }, finishReason: 'stop' });
async function main() {
  let done, error;
  respond = async (config, messages, signal, tools, onStats) => {
    assert.equal(config, snapshot);
    onStats({ promptTokens: 23, outputTokens: 7, tokensPerSecond: 10, speedSource: 'request' });
    return message('Cloud answer');
  };
  cursor = 0;
  let hook = useChatStreaming((id, stats) => { done = stats; }, (id, text) => { error = text; });
  await hook.send('cloud', 'remote', [{ role: 'user', content: 'Hello' }], null, 'normal', snapshot);
  assert.equal(error, undefined);
  assert.equal(done.content, 'Cloud answer');
  assert.equal(done.context.promptTokens, 23);
  assert.equal(done.tokens, 7);
  let toolRuns = 0;
  respond = async (config, messages) => messages.some(m => m.role === 'tool') ? message('Read file successfully') : {
    message: { role: 'assistant', content: '', tool_calls: [{ id: 'read1', type: 'function', function: { name: 'read_project_file', arguments: '{"name":"main.ts"}' } }] }, finishReason: 'tool_calls',
  };
  await hook.send('tool', 'remote', [{ role: 'user', content: 'Read main.ts' }], {
    tools: [{ type: 'function', function: { name: 'read_project_file' } }], execute: async () => { toolRuns++; return { content: 'source code' }; },
  }, 'normal', snapshot);
  assert.equal(toolRuns, 1);
  assert.equal(done.content, 'Read file successfully');
  respond = async () => ({ ...message('Partial answer'), finishReason: 'length' });
  await hook.send('limited', 'remote', [{ role: 'user', content: 'Long task' }], null, 'normal', snapshot);
  assert.equal(done.content, 'Partial answer');
  assert.equal(done.finishReason, 'length');
  assert.equal(calls.at(-1)[5], true, 'chat can surface partial text without executing partial tool calls');
  let release;
  respond = () => new Promise(resolve => { release = resolve; });
  done = undefined;
  const pending = hook.send('stopped', 'remote', [{ role: 'user', content: 'Wait' }], null, 'normal', snapshot);
  await new Promise(resolve => setImmediate(resolve));
  hook.stop('stopped');
  assert.equal(calls.at(-1)[2].aborted, true);
  release(message('Late answer'));
  await pending;
  assert.equal(done, undefined, 'late cloud completion cannot finish a stopped request');
  console.log('cloud-chat: completion, usage, tool follow-up, cancellation passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { global.window = oldWindow; });
