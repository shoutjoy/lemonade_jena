const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const fixture = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/agent/streaming.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { module: fixture, exports: fixture.exports, crypto: webcrypto, performance, TextDecoder, DOMException });
const { readAgentStream, createAgentStream, agentStreamPreview } = fixture.exports;
const encode = value => new TextEncoder().encode(value);
const packet = (delta, finish_reason = null) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\r\n\r\n';
const tool = (args, name = '') => ({ tool_calls: [{ index: 0, ...(name ? { id: 'call-1' } : {}), function: { name, arguments: args } }] });
const response = stream => new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });

(async () => {
  const updates = [];
  let transport;
  const body = new ReadableStream({ start(controller) { transport = controller; } });
  const abort = new AbortController();
  let finished = false;
  const reading = readAgentStream(response(body), abort.signal, update => updates.push(update)).then(data => { finished = true; return data; });
  transport.enqueue(encode(packet(tool('{"name":"main.py","content":"print(\\"안녕', 'create_project_file'))));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(finished, false, 'stream must not resolve or allow execution before completion');
  assert.match(agentStreamPreview(updates.at(-1)), /main\.py/);
  assert.match(agentStreamPreview(updates.at(-1)), /print\("안녕/);
  assert.equal(updates.at(-1).state, 'receiving');
  transport.enqueue(encode(packet(tool('\\")\\n"}'), 'tool_calls')));
  transport.enqueue(encode('data: {"choices":[],"usage":{"completion_tokens":42},"timings":{"predicted_per_second":12}}\r\n\r\ndata: [DONE]\r\n\r\n'));
  const data = await reading;
  assert.equal(data.choices[0].finish_reason, 'tool_calls');
  assert.equal(data.usage.completion_tokens, 42);
  assert.equal(data.timings.predicted_per_second, 12);
  assert.equal(JSON.parse(data.choices[0].message.tool_calls[0].function.arguments).content, 'print("안녕")\n');
  assert.equal(updates.at(-1).state, 'received');
  assert.equal(new Set(updates.map(update => update.id)).size, 1, 'updates replace the same preview');

  const bytes = encode(packet({ content: '한글\ncode', reasoning_content: 'DO_NOT_DISPLAY_REASONING' }, 'stop') + 'data: [DONE]\n\n');
  const fragmented = new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } });
  const unicode = [];
  await readAgentStream(response(fragmented), new AbortController().signal, update => unicode.push(update));
  assert.equal(unicode.at(-1).content, '한글\ncode');
  assert.ok(!JSON.stringify(unicode).includes('DO_NOT_DISPLAY_REASONING'));

  for (const mode of ['disconnect', 'cancel', 'length']) {
    const seen = [];
    let writer;
    const signal = new AbortController();
    const pending = readAgentStream(response(new ReadableStream({ start(controller) { writer = controller; } })), signal.signal, update => seen.push(update));
    writer.enqueue(encode(packet(tool('{"name":"partial.py","content":"incomplete', 'create_project_file'))));
    await new Promise(resolve => setTimeout(resolve, 5));
    if (mode === 'cancel') signal.abort();
    else if (mode === 'disconnect') writer.close();
    else { writer.enqueue(encode(packet({}, 'length') + 'data: [DONE]\n\n')); }
    if (mode === 'length') { const result = await pending; assert.equal(result.choices[0].finish_reason, 'length'); }
    else await assert.rejects(pending, mode === 'cancel' ? { name: 'AbortError' } : /완료 표시 없이 끊겼습니다/);
    assert.match(agentStreamPreview(seen.at(-1)), /incomplete/);
    assert.equal(seen.at(-1).state, mode === 'length' ? 'truncated' : 'interrupted');
  }
  const accumulator = createAgentStream();
  assert.throws(() => accumulator.consume({ choices: [{ delta: { tool_calls: [{ index: 999 }] } }] }), /인덱스/);
  assert.throws(() => accumulator.consume({ error: { message: 'server failed' } }), /server failed/);
  const json = [];
  await readAgentStream(new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'JSON fallback' }, finish_reason: 'stop' }] }), { headers: { 'Content-Type': 'application/json' } }), new AbortController().signal, update => json.push(update));
  assert.equal(json[0].state, 'received');
  console.log('agent streaming: incremental code before completion, split UTF-8/SSE, safe tool assembly, truncation, cancellation, disconnect and reasoning exclusion passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
