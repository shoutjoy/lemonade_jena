const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../src/features/chatHistory/editorCommands.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
});
const loaded = { exports: {} };
Function('exports', 'module', compiled.outputText)(loaded.exports, loaded);
const { editLines } = loaded.exports;

assert.equal(editLines('one\ntwo', 0, 0, 'up'), null);
assert.equal(editLines('one\ntwo', 5, 5, 'down'), null);
assert.equal(editLines('one\ntwo', 0, 7, 'down'), null);
assert.deepEqual(editLines('', 0, 0, 'duplicate'), { content: '\n', start: 1, end: 1 });
assert.deepEqual(editLines('one\ntwo', 5, 5, 'duplicate'), { content: 'one\ntwo\ntwo', start: 9, end: 9 });
assert.deepEqual(editLines('a\nbb\nccc', 2, 5, 'down'), { content: 'a\nccc\nbb', start: 6, end: 8 });
assert.deepEqual(editLines('a\nbb\nccc', 2, 5, 'up'), { content: 'bb\na\nccc', start: 0, end: 3 });
assert.deepEqual(editLines('a\nbb\nccc', 3, 6, 'duplicate'), { content: 'a\nbb\ncb\nccc', start: 6, end: 9 });
assert.deepEqual(editLines('a\n', 2, 2, 'up'), { content: '\na', start: 0, end: 0 });
assert.deepEqual(editLines('한글\n🙂\n끝', 3, 5, 'up'), { content: '🙂\n한글\n끝', start: 0, end: 2 });
console.log('Editor line commands: boundaries, empty lines, multiline selections and Unicode passed.');
