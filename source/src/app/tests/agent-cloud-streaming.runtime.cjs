const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const compile = file => ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const streaming = { exports: {} };
vm.runInNewContext(compile('features/agent/streaming.ts'), { module: streaming, exports: streaming.exports, crypto: webcrypto, performance });
const cloudCode = compile('features/cloudAI/cloudAI.ts');
const profile = { id: 'test', name: 'test', provider: 'custom', baseUrl: 'https://example.test/v1', model: 'mock', contextTokens: 32768, maxOutputTokens: 4096, temperature: 0.2, timeoutSeconds: 30 };

(async () => {
  for (const desktop of [false, true]) {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const updates = [];
    const requests = [];
    const first = { choices: [{ index: 0, delta: { reasoning_content: 'PRIVATE_REASONING', tool_calls: [{ index: 0, id: 'cloud', function: { name: 'create_project_file', arguments: '{"name":"cloud.py","content":"print(' } }] } }] };
    const last = { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '42)"}' }, extra_content: { google: { thought_signature: 'provider-roundtrip-metadata' } } }] }, finish_reason: 'tool_calls' }], usage: { completion_tokens: 22 } };
    const fixture = { exports: {} };
    const host = {
      Channel: class {},
      async invoke(name, args) {
        assert.equal(name, 'cloud_ai_request');
        requests.push(args.request.body);
        args.onChunk.onmessage(first);
        await gate;
        args.onChunk.onmessage(last);
        return {};
      },
    };
    vm.runInNewContext(cloudCode, {
      module: fixture, exports: fixture.exports, crypto: webcrypto, URL, Event, DOMException, AbortController, performance, setTimeout, clearTimeout, TextDecoder,
      window: { ...(desktop ? { __TAURI_INTERNALS__: {} } : {}), dispatchEvent() {} },
      require(name) {
        if (name.includes('/agent/streaming')) return streaming.exports;
        if (name.includes('contextBudget')) return { agentPromptTokens: () => 100 };
        if (name === '@tauri-apps/api/core') return host;
        throw new Error(name);
      },
      async fetch(url, options) {
        requests.push(JSON.parse(options.body));
        return new Response(new ReadableStream({ async start(controller) {
          const send = data => controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(data) + '\n\n'));
          send(first); await gate; send(last); controller.close();
        } }), { headers: { 'Content-Type': 'text/event-stream' } });
      },
    });
    let finished = false;
    const request = fixture.exports.requestCloudCompletion({ profile, apiKey: '' }, [{ role: 'user', content: 'code' }], new AbortController().signal, [], undefined, false, undefined, false, update => updates.push(update)).then(result => { finished = true; return result; });
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.equal(requests[0].stream, true);
    assert.equal(finished, false);
    assert.match(updates[0].tools[0].function.arguments, /print\(/);
    assert.ok(!JSON.stringify(updates).includes('PRIVATE_REASONING'));
    release();
    const result = await request;
    assert.equal(result.finishReason, 'tool_calls');
    assert.equal(JSON.parse(result.message.tool_calls[0].function.arguments).content, 'print(42)');
    assert.equal(result.message.tool_calls[0].extra_content.google.thought_signature, 'provider-roundtrip-metadata');
    assert.equal(updates.at(-1).state, 'received');
  }
  console.log('cloud agent streaming: browser SSE and desktop Channel expose tool drafts before completion without reasoning text');
})().catch(error => { console.error(error); process.exitCode = 1; });
