const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const compile = source => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const helper = { exports: {} };
vm.runInNewContext(compile(fs.readFileSync(path.join(__dirname, '../src/features/agent/contextBudget.ts'), 'utf8')), { exports: helper.exports, module: helper, TextEncoder });
const { agentPromptTokens, fitAgentContext } = helper.exports;
const base = [{ role: 'system', content: 'Keep scope' }, { role: 'user', content: 'Fix bug' }];
const call = { role: 'assistant', tool_calls: [{ id: 'one', type: 'function', function: { name: 'read_project_file', arguments: '{}' } }], content: '' };
const history = [...base, call, { role: 'tool', tool_call_id: 'one', content: 'x'.repeat(18000) }, { ...call, tool_calls: [{ ...call.tool_calls[0], id: 'two' }] }, { role: 'tool', tool_call_id: 'two', content: 'latest' }];
const fitted = fitAgentContext(history, [], 4096, 1600);
assert.equal(fitted.messages[0], base[0]);
assert.equal(fitted.messages[1], base[1]);
assert.equal(fitted.messages.at(-1).content, 'latest');
assert.ok(agentPromptTokens(fitted.messages, []) + 1600 + 256 <= 4096);
assert.equal(history.length, 6);
const largeLatest = fitAgentContext(history.slice(0, 4), [], 4096, 1600);
assert.ok(agentPromptTokens(largeLatest.messages, []) + 1600 + 256 <= 4096);
assert.equal(largeLatest.messages.at(-1).tool_call_id, 'one');
assert.equal(JSON.parse(largeLatest.messages.at(-1).content).truncated, true);
assert.equal(history[3].content.length, 18000);
const completeRead = JSON.stringify({ name: 'main.py', content: 'value = 1\n'.repeat(1100) + '# IMPORTANT_END_OF_FILE' });
const latestRead = [{ role: 'system', content: 'Project rules '.repeat(300) }, base[1], call, { role: 'tool', tool_call_id: 'one', content: completeRead }];
assert.throws(() => fitAgentContext(latestRead, [], 8192, 3276, 1, true), error => error.name === 'AgentLatestReadContextError');
const preservedRead = fitAgentContext(latestRead, [], 8192, 1638, 1, true);
assert.equal(preservedRead.messages.at(-1).content, completeRead, 'a smaller output budget can preserve the latest source in full');
assert.equal(latestRead.at(-1).content, completeRead, 'input remains unchanged while trying budgets');
const largeWrite = [...base, { role: 'assistant', content: '', tool_calls: [{ id: 'saved', type: 'function', function: { name: 'create_project_file', arguments: JSON.stringify({ name: 'main.py', content: 'x'.repeat(12000) }) } }] }, { role: 'tool', tool_call_id: 'saved', content: JSON.stringify({ status: 'saved', files: ['main.py'] }) }];
const compactWrite = fitAgentContext(largeWrite, [], 4096, 1600);
assert.ok(agentPromptTokens(compactWrite.messages, []) + 1600 + 256 <= 4096);
assert.ok(compactWrite.messages.some(message => String(message.content).includes('main.py')));
assert.ok(compactWrite.messages.some(message => String(message.content).includes('saved')));
assert.ok(!compactWrite.messages.some(message => message.role === 'tool'), 'compact a completed argument/result pair together');
assert.equal(largeWrite[2].tool_calls[0].function.arguments.length > 12000, true);

assert.throws(() => fitAgentContext(history.slice(0, 4), [], 512, 400), /최신 도구/);
assert.ok(!fitted.messages.some(message => message.tool_call_id === 'one'));
assert.throws(() => fitAgentContext([{ role: 'system', content: 'x'.repeat(20000) }, base[1]], [], 4096, 1600), /컨텍스트/);
const apiSource = fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8');
const method = apiSource.slice(apiSource.indexOf('  private _agentPromptRatios'), apiSource.indexOf('  async chatCompletionOnce('));
const fixture = { exports: {} };
let expired = false, deadlineDisposals = 0, cleared = 0, intervalCallback;
vm.runInNewContext(compile('export class Client { ' + method + ' }'), {
  module: fixture, exports: fixture.exports, performance, DOMException, agentPromptTokens, fitAgentContext, effectiveSlotContextSize: value => value,
  chatRequestDeadline(signal, seconds) { assert.equal(seconds, 300); return { signal, timedOut: () => expired, dispose: () => deadlineDisposals++ }; },
  setInterval(callback, milliseconds) { assert.equal(milliseconds, 10000); intervalCallback = callback; return 1; },
  clearInterval(id) { assert.equal(id, 1); cleared++; },
});
(async () => {
  const client = new fixture.exports.Client();
  client.loadedModels = [{ model_name: 'local' }];
  client.loadedModelContextSize = async () => 8192;
  const requests = [];
  client._json = async (_, request) => {
    requests.push(request.body);
    return { choices: [{ message: { role: 'assistant', content: 'complete' }, finish_reason: requests.length === 1 ? 'length' : 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 2000 } };
  };
  const notices = [], stats = [];
  const result = await client.agentCompletion('local', history, [], new AbortController().signal, value => stats.push(value), value => notices.push(value));
  assert.equal(result.finishReason, 'stop');
  assert.equal(requests.length, 2);
  assert.ok(requests[1].max_tokens > requests[0].max_tokens);
  assert.equal(stats.length, 2);
  assert.ok(notices.length);
  let overflowRequests = 0;
  client._json = async () => {
    if (++overflowRequests === 1) throw new Error('maximum context length exceeded');
    return { choices: [{ message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }] };
  };
  await client.agentCompletion('local', base, [], new AbortController().signal);
  assert.equal(overflowRequests, 2);
  let requiredRequest;
  client._json = async (_, request) => { requiredRequest = request.body; return { choices: [{ message: call, finish_reason: 'tool_calls' }] }; };
  await client.agentCompletion('local', base, [{ type: 'function', function: { name: 'read_project_file' } }], new AbortController().signal, undefined, undefined, true);
  assert.equal(requiredRequest.tool_choice, 'required');
  client._json = async () => ({ choices: [{ message: call, finish_reason: 'length' }] });
  await assert.rejects(client.agentCompletion('local', base, [], new AbortController().signal), /도구를 실행하지/);
  const repeatedBudgets = [];
  client.loadedModelContextSize = async () => 4096;
  client._json = async (_, request) => { repeatedBudgets.push(request.body.max_tokens); return { choices: [{ message: call, finish_reason: 'length' }] }; };
  await assert.rejects(client.agentCompletion('small-context', [{ role: 'system', content: 'x'.repeat(6000) }, { role: 'user', content: 'y'.repeat(1200) }], [{ type: 'function', function: { name: 'create_project_file', parameters: { type: 'object', properties: { name: { type: 'string' }, content: { type: 'string' } } } } }], new AbortController().signal), error => error.name === 'AgentOutputLimitError');
  assert.equal(new Set(repeatedBudgets).size, repeatedBudgets.length, 'never resend the same truncated output budget');

  const readClient = new fixture.exports.Client();
  readClient.loadedModels = [{ model_name: 'local' }];
  readClient.loadedModelContextSize = async () => 8192;
  const readRequests = [], readNotices = [];
  readClient._json = async (_, request) => {
    readRequests.push(request.body);
    return { choices: [{ message: { role: 'assistant', content: 'reviewed complete source' }, finish_reason: 'stop' }] };
  };
  await readClient.agentCompletion('local', latestRead, [], new AbortController().signal, undefined, text => readNotices.push(text));
  assert.equal(readRequests.length, 1, 'fit locally before sending the inference request');
  assert.ok(readRequests[0].max_tokens < Math.floor(8192 * 0.4), 'reserve space for the full read by lowering output');
  assert.equal(readRequests[0].messages.at(-1).content, completeRead);
  assert.match(readRequests[0].messages.at(-1).content, /IMPORTANT_END_OF_FILE/, 'the model receives the end of the real source, not a prefix excerpt');
  assert.ok(readNotices.some(text => /출력 예산/.test(text)));
  const impossibleRead = [...latestRead.slice(0, -1), { role: 'tool', tool_call_id: 'one', content: JSON.stringify({ name: 'main.py', content: 'x'.repeat(30000) }) }];
  readRequests.length = 0;
  await assert.rejects(readClient.agentCompletion('local', impossibleRead, [], new AbortController().signal), error => error.name === 'AgentLatestReadContextError' && /온전히 전달할 공간/.test(error.message));
  assert.equal(readRequests.length, 0, 'never ask the model to edit an incomplete latest read that cannot fit even with minimum output');

  const capped = new fixture.exports.Client();
  capped.loadedModels = [{ model_name: 'local' }];
  capped.loadedModelContextSize = async () => 65536;
  let cappedBody;
  capped._json = async (_, request) => { cappedBody = request.body; return { choices: [{ message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }] }; };
  await capped.agentCompletion('local', history, [], new AbortController().signal, undefined, undefined, false, undefined, 8192);
  assert.equal(cappedBody.max_tokens, Math.floor(8192 * 0.4), 'explicit context limits output even if runtime is larger');
  assert.ok(agentPromptTokens(cappedBody.messages, []) + cappedBody.max_tokens + 256 <= 8192);

  const heartbeatNotices = [];
  client.loadedModelContextSize = async () => 8192;
  client._json = async () => {
    intervalCallback();
    return { choices: [{ message: { role: 'assistant', content: 'done' }, finish_reason: 'stop' }] };
  };
  await client.agentCompletion('local', base, [], new AbortController().signal, undefined, text => heartbeatNotices.push(text));
  assert.ok(heartbeatNotices.some(text => /모델 응답 대기/.test(text)), 'long requests expose progress without executing incomplete tools');
  assert.equal(deadlineDisposals, cleared, 'every attempted request releases its deadline and heartbeat');
  expired = true;
  client._json = async () => { throw new DOMException('request timed out', 'AbortError'); };
  await assert.rejects(client.agentCompletion('local', base, [], new AbortController().signal), /5분을 초과/);
  assert.equal(deadlineDisposals, cleared, 'timeout also releases resources');
  expired = false;

  const abort = new AbortController(); abort.abort();
  await assert.rejects(client.agentCompletion('local', base, [], abort.signal), { name: 'AbortError' });
  console.log('agent context: budget, paired history compaction, immutable input, retry, incomplete-call rejection, cancellation passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
