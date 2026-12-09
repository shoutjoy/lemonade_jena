const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
function load(filename, dependencies = {}) {
  const result = { exports: {} };
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, filename), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  Function('exports', 'require', compiled)(result.exports, name => dependencies[name] || require(name));
  return result.exports;
}
const api = load('src/features/research/search.ts');
const query = load('src/features/research/query.ts', { './search': api });
(async () => {
  const requested = [];
  const result = await query.academicSearch('부모코칭 역량에 대해서 개념과 요인을 설명해줘.', ['openalex', 'crossref'], undefined, async (provider, text) => {
    requested.push({ provider, query: text });
    const url = new URL(provider === 'openalex' ? 'https://api.openalex.org/works' : 'https://api.crossref.org/works');
    url.searchParams.set(provider === 'openalex' ? 'search.title_and_abstract' : 'query.bibliographic', text);
    url.searchParams.set(provider === 'openalex' ? 'per_page' : 'rows', '16');
    const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
    if (!response.ok) throw new Error(`${provider}: ${response.status}`);
    return api.parseResults(provider, await response.text());
  });
  assert.ok(result.records.length > 0, JSON.stringify(result.warnings));
  assert.ok(result.records.some(r => r.abstract));
  assert.ok(result.records.every(r => !/원효|교방춤|다자이|Intercultural Korean|Organizational IT/.test(r.title)));
  assert.ok(requested.every(r => !/대해서|설명해줘|^You\b/.test(r.query)));
  const evidence = { requested, count: result.records.length, papers: result.records.map(({ title, doi, abstract }) => ({ title, doi, hasAbstract: !!abstract })), warnings: result.warnings };
  fs.writeFileSync(path.resolve(root, '../../../evidence/research-relevance-live.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
