const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../src/api.ts'), 'utf8');
const method = source.slice(source.indexOf('  async agentReady('), source.indexOf('  private _agentPromptRatios'));
let expired = false, disposed = 0, seconds;
const fixture = { exports: {} };
vm.runInNewContext(ts.transpileModule('export class Client {' + method + '}', {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  module: fixture, exports: fixture.exports, DOMException,
  chatRequestDeadline(signal, duration) {
    seconds = duration;
    return { signal, timedOut: () => expired, dispose: () => disposed++ };
  },
});

(async () => {
  const client = new fixture.exports.Client();
  const controller = new AbortController();
  let received;
  client.health = async signal => { received = signal; };
  await client.agentReady(controller.signal);
  assert.equal(received, controller.signal);
  assert.equal(seconds, 10);
  assert.equal(disposed, 1);
  client.health = async () => { throw new Error('connection refused'); };
  await assert.rejects(client.agentReady(controller.signal), /로컬 서버 연결 실패.*connection refused/);
  expired = true;
  await assert.rejects(client.agentReady(controller.signal), /10초 안에 응답하지 않았습니다/);
  controller.abort();
  await assert.rejects(client.agentReady(controller.signal), { name: 'AbortError' });
  assert.equal(disposed, 4, 'all outcomes release the deadline');
  console.log('agent readiness: health check, deadline, connection errors, cancellation and cleanup passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
