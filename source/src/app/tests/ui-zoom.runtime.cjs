const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

let handler;
let zoom = 1;
const window = {
  addEventListener(type, callback, capture) {
    assert.equal(type, 'keydown');
    assert.equal(capture, true);
    handler = callback;
  },
  removeEventListener(type, callback, capture) {
    assert.equal(type, 'keydown');
    assert.equal(callback, handler);
    assert.equal(capture, true);
    handler = undefined;
  },
};
const source = fs.readFileSync(path.resolve(__dirname, '../src/uiZoom.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
});
const context = { window, exports: {} };
vm.runInNewContext(compiled.outputText, context);
const cleanup = context.exports.installUiZoomShortcuts();

function press(overrides, expectedHandled) {
  let prevented = false;
  let stopped = false;
  handler({
    key: '', code: '', ctrlKey: true, metaKey: false, altKey: false, isComposing: false,
    preventDefault() { prevented = true; },
    stopImmediatePropagation() { stopped = true; },
    ...overrides,
  });
  assert.equal(prevented, expectedHandled);
  assert.equal(stopped, expectedHandled);
}

press({ key: '=' }, false);
window.api = { zoomIn: () => { zoom += 1; }, zoomOut: () => { zoom -= 1; } };
press({ key: '=' }, true);
press({ key: '+', shiftKey: true }, true);
press({ code: 'NumpadAdd' }, true);
assert.equal(zoom, 4);
press({ key: '-' }, true);
press({ code: 'NumpadSubtract' }, true);
press({ key: '-', ctrlKey: false, metaKey: true }, true);
assert.equal(zoom, 1);
for (const overrides of [
  { key: '=', ctrlKey: false },
  { key: '-', altKey: true },
  { key: '=', isComposing: true },
  { key: 'k' },
]) press(overrides, false);
assert.equal(zoom, 1);
cleanup();
assert.equal(handler, undefined);
console.log('UI zoom shortcuts: passed');
