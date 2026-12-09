const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const MarkdownIt = require('markdown-it');

const filename = path.resolve(__dirname, '../src/features/chat/markdownFormatting.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
});
const record = { exports: {} };
Function('require', 'exports', 'module', compiled.outputText)(require, record.exports, record);
const md = new MarkdownIt().use(record.exports.markdownFormatting);

for (const term of ['부모코칭(Parent Coaching)', '부모코칭 (Parent Coaching)', '"인용"', '(괄호)', '[대괄호]', '100%', 'C++', 'A & B', '경로/파일', '중요!']) {
  assert.ok(md.render(`**${term}**이란`).includes(`<strong>${md.utils.escapeHtml(term)}</strong>이란`), term);
  assert.ok(md.render(`문장**${term}**입니다`).includes('<strong>'), term);
}
assert.match(md.render('**굵게 *기울임* 함께**입니다'), /<strong>굵게 <em>기울임<\/em> 함께<\/strong>입니다/);
assert.match(md.render('**첫째**와 **둘째**'), /<strong>첫째<\/strong>와 <strong>둘째<\/strong>/);
for (const source of [String.raw`\**문자**`, '**미완성', '** 공백 **', '`**코드(예시)**`', '```text\n**코드(예시)**\n```']) {
  assert.ok(!md.render(source).includes('<strong>'), source);
}
for (const source of [
  '$x^2$', '$$x^2$$', '$$\nx^2 + y^2\n$$', String.raw`\(x^2\)`, String.raw`\[x^2\]`,
  String.raw`\[
\frac{a}{b}
\]`, String.raw`문장 \[x^2\] 끝`, '/(x^2/)', '/[x^2/]',
  String.raw`**수식(\(x^2\))**입니다`, String.raw`$\frac{a}{b} + \sqrt{x}$`,
  '`$x$`', '`StudyTime (계수 $\\beta_1$)`', '`계수 \\(\\beta_1\\)`', '`계수 /[x^2/]`',
]) {
  assert.match(md.render(source), /class="katex"/, source);
  assert.ok(!md.render(source).includes('katex-error'), source);
}
for (const source of ['```tex\n\\[x^2\\]\n```', String.raw`\(미완성`, '$미완성', '가격 $5 또는 $10']) {
  assert.ok(!md.render(source).includes('class="katex"'), source);
}
assert.match(md.render(String.raw`\(\frac{\)`), /katex-error/);
assert.match(md.render('문장 /(x^2/) 다음 /[y^2/] 끝'), /class="katex"/);
assert.ok(!md.render(String.raw`\(\href{javascript:alert(1)}{x}\)`).includes('href="javascript:'));
const mixedCode = md.render('`StudyTime (계수 $\\beta_1$)`');
assert.match(mixedCode, /<code>StudyTime \(계수 <\/code><eq>/);
assert.match(mixedCode, /class="katex"/);
assert.match(mixedCode, /<code>\)<\/code>/);
assert.match(md.render('`**그대로** <img src=x onerror=alert(1)> $x$`'), /<code>\*\*그대로\*\* &lt;img/);
assert.match(md.render('`가격 $5 또는 $10`'), /<code>가격 \$5 또는 \$10<\/code>/);
console.log('Bold punctuation, Korean boundaries, nested Markdown, math delimiters, literal code and untrusted TeX passed.');
