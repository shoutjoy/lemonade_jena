const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');
const fixture = { exports: {} };
let chunks = [], desktop = false, truncated = false;
const encode = new TextEncoder();
const context = {
  module: fixture, exports: fixture.exports, crypto: webcrypto, URL, AbortController, DOMException,
  setTimeout, clearTimeout, performance, TextDecoder, window: {},
  require(name) {
    if (name === '@tauri-apps/api/core') return {
      Channel: class {},
      invoke: async (command, args) => {
        assert.equal(command, 'cloud_ai_request');
        assert.equal(args.request.body.stream, true);
        for (const chunk of chunks) args.onChunk.onmessage(chunk);
        return {};
      },
    };
    return { agentPromptTokens: () => 10 };
  },
  fetch: async (url, options) => {
    assert.equal(JSON.parse(options.body).stream, true);
    const data = encode.encode(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\r\n\r\n`).join('') + (truncated ? '' : 'data: [DONE]\n\n'));
    let offset = 0;
    return { ok: true, headers: new Headers({ 'content-type': 'text/event-stream' }), body: new ReadableStream({
      pull(controller) {
        if (offset === data.length) return controller.close();
        controller.enqueue(data.slice(offset, offset += Math.min(7, data.length - offset)));
      },
    }) };
  },
};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/cloudAI/cloudAI.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, context);
const { createCloudProfile, requestCloudCompletion } = fixture.exports;
const signal = new AbortController().signal;
const delta = value => ({ choices: [{ index: 0, delta: value, finish_reason: null }] });
(async () => {
  for (desktop of [false, true]) {
    context.window.__TAURI_INTERNALS__ = desktop ? {} : undefined;
    const snapshot = { profile: createCloudProfile('exaone'), apiKey: 'fixture-secret' };
    let updates = [], stats;
    chunks = [delta({ reasoning_content: '생각 중' }), delta({ content: '안녕' }), delta({ content: '하세요' }),
      { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      { choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } }];
    let result = await requestCloudCompletion(snapshot, [{ role: 'user', content: 'Hello' }], signal, [], value => stats = value, true, (content, reasoning) => updates.push({ content, reasoning }));
    assert.equal(result.message.content, '안녕하세요');
    assert.equal(result.message.reasoning_content, '생각 중');
    assert.equal(stats.outputTokens, 5);
    assert.ok(updates.some(update => update.content === '안녕'));
    assert.ok(updates.some(update => update.reasoning === '생각 중' && !update.content));
    chunks = [delta({ tool_calls: [{ index: 0, id: 'call-1', function: { name: 'read_file', arguments: '{"name":' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: '"a.ts"}' } }] }),
      { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }];
    result = await requestCloudCompletion(snapshot, [], signal, [], undefined, true, () => {});
    assert.equal(result.message.tool_calls[0].function.arguments, '{"name":"a.ts"}');
    assert.equal(result.message.tool_calls[0].id, 'call-1');
    truncated = true;
    chunks = [delta({ content: 'partial' })];
    await assert.rejects(requestCloudCompletion(snapshot, [], signal, [], undefined, true, () => {}), /완료되지/);
    truncated = false;
    chunks = [{ error: { message: 'invalid fixture-secret' } }];
    await assert.rejects(requestCloudCompletion(snapshot, [], signal, [], undefined, true, () => {}), error => error.message.includes('[redacted]') && !error.message.includes('fixture-secret'));
  }
  console.log('Cloud SSE: browser/desktop, split UTF-8, live text/reasoning, tools, usage, truncation and errors passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
