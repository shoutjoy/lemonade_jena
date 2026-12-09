const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const modulePath = path.resolve(__dirname, '../src/features/chatHistory/conversationExport.ts');
const compiled = ts.transpileModule(fs.readFileSync(modulePath, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
});
const record = { exports: {} };
Function('exports', 'module', compiled.outputText)(record.exports, record);
const { conversationMarkdown, conversationFilename } = record.exports;
const answer = '한글 답변\n\n```python\nprint("안녕")\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |';
const text = conversationMarkdown({
  title: '테스트 대화', updatedAt: 0, model: { name: 'local-model' },
  messages: [
    { role: 'user', content: '질문입니다' },
    { role: 'assistant', content: answer, thinking: 'private reasoning', toolCalls: [{ args: 'secret' }] },
    { role: 'user', content: '첨부 확인', images: ['data:image/png;base64,PRIVATE'], audioName: 'sound.wav' },
  ],
});
assert.ok(text.includes(answer));
assert.ok(text.indexOf('## User') < text.indexOf('## Assistant'));
assert.ok(text.includes('1970-01-01T00:00:00.000Z'));
assert.ok(text.includes('media files are not included'));
assert.ok(!text.includes('PRIVATE'));
assert.ok(!text.includes('private reasoning'));
assert.ok(!text.includes('secret'));
assert.equal(Buffer.from(text, 'utf8').toString('utf8'), text);
assert.equal(conversationFilename('CON'), '_CON.md');
assert.equal(conversationFilename('NUL.txt'), '_NUL.txt.md');
assert.equal(conversationFilename('한글:제목?'), '한글_제목_.md');
assert.equal(conversationFilename(' . '), 'conversation.md');
assert.equal(conversationFilename('export.md'), 'export.md');
assert.ok(conversationFilename('가'.repeat(300)).length <= 103);
console.log('Conversation export: Markdown, UTF-8, attachment policy and Windows filenames passed.');
