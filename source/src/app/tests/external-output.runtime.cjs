const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(require('node:path').join(__dirname, '../src/features/chatHistory/externalOutput.ts'), 'utf8');

function fixture() {
  const calls = [];
  const writes = [];
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    exports, console, window: { __TAURI_INTERNALS__: {} }, require: () => ({ invoke: (command, args) => {
      calls.push({ command, args });
      if (command === 'begin_external_output') return Promise.resolve('session');
      if (command === 'write_external_output') return new Promise((resolve, reject) => writes.push({ resolve, reject }));
      return Promise.resolve({ id: 'target', title: 'test editor' });
    } }),
  });
  return { api: exports, calls, writes };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  const target = { id: 'target', title: 'test' };
  {
    const { api, calls, writes } = fixture();
    const session = await api.beginExternalOutput(target, 'stream');
    const first = session.update('한😀');
    const second = session.update('한😀글');
    const final = session.finish('한😀글\n완료');
    assert.equal(writes.length, 1);
    writes[0].resolve(); await tick();
    assert.equal(calls.filter(c => c.command === 'write_external_output').at(-1).args.content, '한😀글\n완료');
    writes[1].resolve(); await Promise.all([first, second, final]);
    session.end(); await tick();
    assert.equal(calls.at(-1).command, 'end_external_output');
    await assert.rejects(session.update('late'));
  }
  {
    const { api, calls, writes } = fixture();
    const session = await api.beginExternalOutput(target, 'complete');
    await session.update('partial');
    assert.equal(writes.length, 0);
    const final = session.finish('complete'); writes[0].resolve(); await final;
    session.end(); await tick();
    assert.equal(calls.filter(c => c.command === 'write_external_output').length, 1);
  }
  {
    const { api, calls, writes } = fixture();
    const session = await api.beginExternalOutput(target, 'stream');
    const pending = session.update('partial'); session.update('queued').catch(() => {});
    session.end(); writes[0].resolve(); await pending; await tick();
    assert.equal(writes.length, 1, 'stop must discard pending content');
    assert.equal(calls.at(-1).command, 'end_external_output');
  }
  {
    const { api, writes } = fixture();
    const session = await api.beginExternalOutput(target, 'stream');
    const pending = session.update('partial');
    writes[0].reject(new Error('focus changed')); await assert.rejects(pending, /focus changed/);
    await assert.rejects(session.finish('complete'));
    session.end(); await tick();
    assert.equal(writes.length, 1, 'failed input must never retry a partial batch');
  }
  console.log('external output passed: coalescing, Unicode, completed-only, stop, focus failure, cleanup');
})().catch(error => { console.error(error); process.exitCode = 1; });
