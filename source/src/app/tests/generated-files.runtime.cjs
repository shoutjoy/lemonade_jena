const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { spawnSync } = require('node:child_process');
const cache = new Map();
let nativeInvoke;
function load(filename) {
  filename = path.resolve(__dirname, filename);
  if (cache.has(filename)) return cache.get(filename);
  const mod = { exports: {} };
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;
  Function('require', 'exports', 'module', compiled)(name => name.startsWith('.')
    ? load(path.relative(__dirname, path.resolve(path.dirname(filename), name + '.ts')))
    : name === '@tauri-apps/api/core' ? { invoke: (...args) => nativeInvoke(...args) } : require(name), mod.exports, mod);
  cache.set(filename, mod.exports);
  return mod.exports;
}
const files = load('../src/features/chatHistory/generatedFiles.ts');
const { buildFileRuntime } = load('../src/tools/fileTools.ts');
const projectWorkspace = load('../src/features/chatHistory/projectWorkspace.ts');
const { fileLanguage, resolveProjectAsset } = load('../src/features/chatHistory/codeWorkspace.ts');
const { prepareToolCallsForStorage } = load('../src/features/chatHistory/toolCallPersistence.ts');

(async () => {
  for (const [name, language] of [['main.py', 'python'], ['app.js', 'javascript'], ['index.html', 'xml'], ['theme.style', 'css'], ['note.txt', 'plaintext'], ['run.bat', 'dos']]) assert.equal(fileLanguage(name).language, language);
  assert.equal(resolveProjectAsset('pages/index.html', '../style.css?version=1'), 'style.css');
  assert.equal(resolveProjectAsset('pages/index.html', './scripts/app.js'), 'pages/scripts/app.js');
  for (const ref of ['../../escape', 'https://example.com/a.js', '//example.com/a.js', 'C:/x', '..%2F..%2Fescape', 'a\\b']) assert.throws(() => resolveProjectAsset('pages/index.html', ref));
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
  const calls = [];
  let changeEvents = 0;
  global.window = { __TAURI_INTERNALS__: true, dispatchEvent() { changeEvents++; } };
  nativeInvoke = async (command, args) => {
    calls.push({ command, args });
    if (command === 'list_project_files') return { files: ['src/main.py'], truncated: false };
    if (command === 'read_project_file') return 'print("before")\n';
    if (command === 'write_project_files') return;
    throw new Error(`Unexpected native command: ${command}`);
  };
  const project = { id: 'selected-project', path: 'C:/test-project' };
  projectWorkspace.setProject(project);
  projectWorkspace.setActiveProjectFile(project.id, 'src/main.py');
  const projectRuntime = buildFileRuntime('', project);
  assert.match(projectRuntime.systemPrompt, /active saved project file.*src\/main.py/);
  assert.match(projectRuntime.systemPrompt, /Do not make the user download and re-upload/);
  assert.equal(runtime.tools.length, 2);
  assert.equal(projectRuntime.tools.length, 6);
  const projectCall = (name, args = {}) => projectRuntime.execute({ id: 'project', type: 'function', function: { name, arguments: JSON.stringify(args) } });
  assert.deepEqual(JSON.parse((await projectCall('list_project_files')).content).files, ['src/main.py']);
  const original = JSON.parse((await projectCall('read_project_file', { name: 'src/main.py' })).content).content;
  const edits = [{ name: 'src/main.py', content: 'print("after")\n', expectedContent: original }, { name: 'README.md', content: '# App', expectedContent: null }];
  assert.equal(JSON.parse((await projectCall('write_project_files', { files: edits })).content).status, 'saved');
  assert.deepEqual(calls.at(-1), { command: 'write_project_files', args: { id: project.id, files: edits } });
  assert.equal(changeEvents, 1);
  const targetRuntime = buildFileRuntime('', project, 'src/main.py');
  assert.deepEqual(targetRuntime.tools.map(tool => tool.function.name), ['read_project_file', 'edit_project_file']);
  const targetCall = (name, args = {}) => targetRuntime.execute({ id: 'target', type: 'function', function: { name, arguments: JSON.stringify(args) } });
  assert.equal((await targetCall('edit_project_file', { name: 'src/main.py', oldText: 'before', newText: 'after' })).error, true);
  assert.equal((await targetCall('read_project_file', { name: 'README.md' })).error, true);
  assert.equal((await targetCall('list_project_files')).error, true);
  assert.equal((await targetCall('read_project_file', { name: 'src/main.py' })).error, undefined);
  assert.equal((await targetCall('edit_project_file', { name: 'src/main.py', oldText: 'missing', newText: 'after' })).error, true);
  assert.equal(JSON.parse((await targetCall('edit_project_file', { name: 'src/main.py', oldText: 'before', newText: 'after' })).content).status, 'saved');
  assert.deepEqual(calls.at(-1).args.files, [{ name: 'src/main.py', content: 'print("after")\n', expectedContent: 'print("before")\n' }]);
  assert.equal(JSON.parse((await targetCall('edit_project_file', { name: 'src/main.py', oldText: 'after', newText: 'final' })).content).status, 'saved');
  assert.deepEqual(calls.at(-1).args.files, [{ name: 'src/main.py', content: 'print("final")\n', expectedContent: 'print("after")\n' }]);
  const editChangeEvents = changeEvents;
  projectWorkspace.setProject(null);
  let restoreResolve;
  nativeInvoke = async command => command === 'restore_project' ? new Promise(resolve => { restoreResolve = resolve; }) : null;
  const restoring = projectWorkspace.restoreRememberedProject();
  await new Promise(resolve => setImmediate(resolve));
  const manual = { id: 'manual', path: 'C:/manual-project' };
  projectWorkspace.setProject(manual);
  restoreResolve(project);
  assert.equal((await restoring).id, 'manual');
  await projectWorkspace.disconnectProject();
  assert.equal(await projectWorkspace.restoreRememberedProject(), null);
  const callCount = calls.length;
  assert.equal((await projectCall('write_project_files', { files: [{ name: '../escape.py', content: '' }] })).error, true);
  assert.equal(calls.length, callCount);
  nativeInvoke = async () => { throw new Error('File changed externally'); };
  assert.equal((await projectCall('write_project_files', { files: edits })).error, true);
  const conflict = await targetCall('edit_project_file', { name: 'src/main.py', oldText: 'final', newText: 'must not save' });
  assert.equal(conflict.error, true);
  assert.match(JSON.parse(conflict.content).error, /File changed externally/);
  assert.equal(changeEvents, editChangeEvents);
  console.log('Generated files: paths, UTF-8 ZIP/CRC interoperability, tools, persistence, browser download passed.');
  console.log('Project tools: selected-folder catalog, list/read/edit/create routing, original content, native errors and refresh events passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
