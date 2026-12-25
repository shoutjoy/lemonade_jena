const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { spawnSync } = require('node:child_process');
const cache = new Map();
function load(filename) {
  filename = path.resolve(__dirname, filename);
  if (cache.has(filename)) return cache.get(filename);
  const mod = { exports: {} };
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  Function('require', 'exports', 'module', compiled)(name => name.startsWith('.')
    ? load(path.relative(__dirname, path.resolve(path.dirname(filename), name + '.ts')))
    : require(name), mod.exports, mod);
  cache.set(filename, mod.exports);
  return mod.exports;
}
const files = load('../src/features/chatHistory/generatedFiles.ts');
const { buildFileRuntime } = load('../src/tools/fileTools.ts');
const { prepareToolCallsForStorage } = load('../src/features/chatHistory/toolCallPersistence.ts');

(async () => {
  for (const name of ['../x.py', '/x', 'C:/x', 'a\\b', 'NUL.txt', 'x/CON', 'x.', 'x//a', '']) {
    assert.throws(() => files.validateFiles([{ name, content: '' }]), name);
  }
  assert.throws(() => files.validateFiles([{ name: 'A.py', content: '' }, { name: 'a.py', content: '' }]));
  assert.throws(() => files.validateFiles([{ name: 'x', content: '한'.repeat(2 * 1024 * 1024) }]));
  const blocks = files.codeFiles('```python filename=src/안녕.py\nprint("안녕")\n```\n\n```md title=README.md\n# 사용법\n```\n```options\n{}\n```');
  assert.deepEqual(blocks.map(file => file.name), ['src/안녕.py', 'README.md']);
  const zip = files.filesZip([...blocks, blocks[0], { name: 'empty.txt', content: '' }]);
  const check = spawnSync('python', ['-c', 'import sys,io,zipfile; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None; assert z.namelist()==["src/안녕.py","README.md","src/안녕-2.py","empty.txt"]; assert z.read("src/안녕.py").decode()==\'print("안녕")\\n\'; assert z.read("empty.txt")==b""'], { input: zip });
  assert.equal(check.status, 0, check.stderr.toString());
  const runtime = buildFileRuntime('# 대화\n질문과 답변');
  const call = (name, args) => runtime.execute({ id: 'test', type: 'function', function: { name, arguments: JSON.stringify(args) } });
  const result = await call('create_download', { files: blocks });
  assert.deepEqual(result.generatedFiles, blocks);
  assert.equal(JSON.parse(result.content).status, 'ready');
  assert.equal((await call('create_download', { files: [{ name: '../escape.py', content: '' }] })).error, true);
  assert.equal((await call('export_chat_history', {})).generatedFiles[0].content, '# 대화\n질문과 답변');
  const restored = JSON.parse(JSON.stringify(prepareToolCallsForStorage([{ name: 'create_download', args: '', result: 'ready', status: 'done', generatedFiles: blocks }])));
  assert.deepEqual(restored[0].generatedFiles, blocks);
  global.window = { __TAURI_INTERNALS__: false, setTimeout: fn => fn() };
  let clicked = false;
  global.document = { createElement: () => ({ style: {}, click() { clicked = true; }, remove() {} }), body: { appendChild() {} } };
  assert.equal(await files.saveGeneratedFile(blocks[0]), '다운로드를 시작했습니다.');
  assert.equal(clicked, true);
  console.log('Generated files: paths, UTF-8 ZIP/CRC interoperability, tools, persistence, browser download passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
