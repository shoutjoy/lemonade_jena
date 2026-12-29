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
  effectiveSlotContextSize(configured, recipe, launch) { return configured / (launch?.parallel || 1); },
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
  expired = false;
  function preparedClient(runtime) {
    const next = new fixture.exports.Client();
    next.loadedModels = runtime ? [runtime] : [];
    next.health = async () => {};
    next.loadedModelContextSize = async current => current?.context || 4096;
    next.loads = [];
    const loaded = (kind, model, options) => {
      next.loads.push({ kind, model, options });
      next.loadedModels = [{ ...runtime, model_name: model, recipe: runtime?.recipe || 'llamacpp', context: options.ctx_size }];
    };
    next.loadModel = async (model, options) => loaded('load', model, options);
    next.reloadModel = async (model, options) => loaded('reload', model, options);
    return next;
  }
  const readySignal = new AbortController().signal;
  const statuses = [];
  const small = preparedClient({ model_name: 'local', recipe: 'llamacpp', context: 4096 });
  await small.agentReady(readySignal, 'local', text => statuses.push(text));
  assert.equal(small.loads.length, 1);
  assert.equal(small.loads[0].kind, 'reload');
  assert.equal(small.loads[0].options.ctx_size, 8192);
  assert.match(statuses[0], /8,192/);
  assert.match(statuses[0], /저장된 설정은 변경하지 않습니다/);
  const large = preparedClient({ model_name: 'local', recipe: 'llamacpp', context: 16384 });
  await large.agentReady(readySignal, 'local');
  assert.equal(large.loads.length, 0, 'do not reduce an already sufficient context');
  const custom = preparedClient({ model_name: 'local', recipe: 'llamacpp', context: 8192 });
  await custom.agentReady(readySignal, 'local', undefined, 32768);
  assert.equal(custom.loads[0].options.ctx_size, 32768);
  await custom.agentReady(readySignal, 'local', undefined, 16384);
  assert.equal(custom.loads[1].options.ctx_size, 16384, 'explicit setting can reduce context');
  await custom.agentReady(readySignal, 'local', undefined, 16384);
  assert.equal(custom.loads.length, 2, 'unchanged setting does not reload');
  await assert.rejects(custom.agentReady(readySignal, 'local', undefined, 0), /정수/);
  const cold = preparedClient();
  await cold.agentReady(readySignal, 'local');
  assert.equal(cold.loads[0].kind, 'load');
  assert.equal(cold.loads[0].options.ctx_size, 8192);
  const parallel = preparedClient({ model_name: 'local', recipe: 'llamacpp', context: 8192, launch_command: { parallel: 2 } });
  await parallel.agentReady(readySignal, 'local');
  assert.equal(parallel.loads[0].options.ctx_size, 16384, 'reserve 8192 per slot');
  const busy = preparedClient({ model_name: 'local', recipe: 'llamacpp', context: 4096, is_busy: true });
  await assert.rejects(busy.agentReady(readySignal, 'local'), /다른 작업/);
  assert.equal(busy.loads.length, 0, 'never reload another active task');
  const unsupported = preparedClient({ model_name: 'local', recipe: 'other', context: 4096 });
  await unsupported.agentReady(readySignal, 'local');
  assert.equal(unsupported.loads.length, 0);
  const cancelled = preparedClient({ model_name: 'local', recipe: 'llamacpp', context: 4096 });
  const cancel = new AbortController();
  cancelled.reloadModel = async () => { cancel.abort(); };
  await assert.rejects(cancelled.agentReady(cancel.signal, 'local'), { name: 'AbortError' });
  const ignored = preparedClient({ model_name: 'local', recipe: 'llamacpp', context: 4096 });
  ignored.reloadModel = async () => {};
  await assert.rejects(ignored.agentReady(readySignal, 'local'), /8,192토큰 이상으로 확보하지 못했습니다/);
  const rejected = preparedClient({ model_name: 'local', recipe: 'llamacpp', context: 4096 });
  rejected.reloadModel = async () => { throw new Error('backend rejected context'); };
  await assert.rejects(rejected.agentReady(readySignal, 'local'), /backend rejected context/);
  const sizeCancelled = preparedClient({ model_name: 'local', recipe: 'llamacpp', context: 4096 });
  const sizeCancel = new AbortController();
  sizeCancelled.loadedModelContextSize = async () => { sizeCancel.abort(); return 4096; };
  await assert.rejects(sizeCancelled.agentReady(sizeCancel.signal, 'local'), { name: 'AbortError' });
  assert.equal(sizeCancelled.loads.length, 0);
  console.log('agent readiness: health deadline, context preparation, cold load, slot context, busy guard and cancellation passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
