const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
function callback(file, marker, callee) {
  const name = path.join(root, file);
  const tree = ts.createSourceFile(name, fs.readFileSync(name, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found;
  function visit(node) {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === callee) {
      const arrow = node.arguments[0];
      if (arrow && ts.isArrowFunction(arrow) && arrow.getText(tree).includes(marker)) found = arrow.getText(tree);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.ok(found, `${file}: selection reconciliation callback exists`);
  return found;
}
const gguf = { model_name: 'Gemma-4-E4B-it-GGUF', type: 'llm' };
const npu = 'gemma4-it-e4b-FLM';
const info = { id: npu, recipe: 'flm', downloaded: true, labels: ['chat'] };
const app = callback('src/App.tsx', 'virtualOmni', 'setCurrentModel');
for (const loadedModels of [[gguf], [], [{ model_name: npu, type: 'llm' }]]) {
  const choose = vm.runInNewContext(`(${app})`, {
    dictationTarget: null, loadedModels, rawLoadedModels: loadedModels, knownInfos: [info],
    infoSelectable: name => name === npu,
    modelHelpers: { canSelectInComposer: () => true, findModelInfoByName: () => null, isCollectionModel: () => false, selectPreferredLoadedModel: models => models[0] },
  });
  assert.equal(choose(npu), npu, 'pending NPU selection survives stale, empty and ready health snapshots');
  if (loadedModels.length) assert.equal(choose(null), loadedModels[0].model_name, 'initial selection still adopts a loaded model');
}
const chat = callback('src/components/ChatView.tsx', 'selectedStillUsable', 'useEffect');
const selected = [];
vm.runInNewContext(`(${chat})()`, {
  selectedModel: npu, dictationTarget: null, knownModelInfos: [info], loadedModels: [gguf],
  findModelInfoByName: () => info, canSelectInComposer: () => true,
  isComposerSelectableCapability: kind => kind === 'chat', capabilityFromModelInfo: () => 'chat',
  isRouterModelInfo: () => false, lemonadeDefaultModel: () => null,
  selectPreferredLoadedModel: () => gguf, onModelSelect: name => selected.push(name),
});
assert.deepEqual(selected, [], 'chat health fallback must not replace a selected NPU model with the previous GGUF');
console.log('PASS: NPU model selection survives stale health, unload/load gaps and chat reconciliation');
