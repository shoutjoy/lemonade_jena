const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
function load(name) {
  const filename = path.resolve(__dirname, '../src/features/chatHistory', name + '.ts');
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  });
  const record = { exports: {} };
  Function('require', 'exports', 'module', compiled.outputText)(id => load(id.replace('./', '')), record.exports, record);
  return record.exports;
}
const { isMarkdownExportRequest, requestedMarkdownFilename, parseMarkdownExportRef, markdownExportContent } = load('markdownRequest');
for (const text of ['README.md 파일을 만들어줘', '프로젝트의 설명을 Markdown 파일로 만들어줘', 'Create README.md and main.py in a ZIP']) {
  assert.equal(isMarkdownExportRequest(text), false, text);
}
for (const request of ['학술검색내용과 응답이 된 것 (이어쓰기)까지 모두 한개의 .md파일로 만들어줘', '지금까지 내용을 마크다운으로 저장해줘', '전체 대화를 .md 파일로 만들어달라', 'md파일로 저장해줘', 'Export this conversation as Markdown', 'Can you export this as Markdown?', '/export md']) {
  assert.equal(isMarkdownExportRequest(request), true, request);
}
for (const text of ['.md 파일 만드는 기능을 구현해줘', 'Markdown으로 저장하는 방법', 'md 파일 저장 가능한가?', 'Markdown 파일로 저장하지 마', 'Explain Markdown', '논문을 검색해줘']) {
  assert.equal(isMarkdownExportRequest(text), false, text);
}
assert.equal(requestedMarkdownFilename('"연구 결과.md"로 만들어줘', 'default'), '연구 결과.md');
assert.equal(requestedMarkdownFilename('CON.md 파일로 저장해줘', 'default'), '_CON.md');
assert.equal(parseMarkdownExportRef({ filename: '../bad.md', messageCount: 2 }).filename, '.._bad.md');
assert.equal(parseMarkdownExportRef({ filename: 'x.md', messageCount: -1 }), undefined);
const content = markdownExportContent({ title: '검색', updatedAt: 0, messages: [
  { role: 'user', content: '초록: 원문 검색자료 https://example.org' },
  { role: 'assistant', content: '첫 답변' },
  { role: 'assistant', content: '이어쓰기 마지막' },
  { role: 'assistant', content: '나중 답변' },
] }, { filename: '검색.md', messageCount: 3 });
assert.ok(content.includes('초록: 원문 검색자료 https://example.org'));
assert.ok(content.includes('이어쓰기 마지막'));
assert.ok(!content.includes('나중 답변'));
console.log('Markdown chat request detection, filenames, snapshot scope and continuation export passed.');
