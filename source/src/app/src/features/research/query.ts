import { clean, mergeResults, search, type Provider, type SearchRecord } from './search';

export type QueryTranslator = (topic: string) => Promise<string>;
export interface QueryPlan { topic: string; english: string; groups: string[][]; adjacent: number[][] }
const vocabulary: Record<string, string[]> = {
  부모: ['parent', 'parental', 'parenting'], 코칭: ['coaching', 'coach'],
  역량: ['competency', 'competence', 'competencies', 'skill', 'capability', 'capabilities'],
  양육: ['parenting', 'childrearing'], 효능감: ['efficacy'], 자기효능감: ['self efficacy'],
  교육: ['education', 'educational'], 교사: ['teacher'], 아동: ['child', 'children'],
  청소년: ['adolescent', 'youth'], 우울: ['depression', 'depressive'], 불안: ['anxiety'],
  인공지능: ['artificial intelligence'], 생성형: ['generative'], 학습: ['learning'],
};
const stopWords = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'for', 'to', 'with', 'about', 'research', 'study', 'studies', 'concept', 'concepts', 'factor', 'factors', 'explain', 'describe', 'please', 'you']);
const englishStem = (value: string) => value.toLowerCase().replace(/competenc(?:y|ies|e)\b/g, 'competenc').replace(/capabilit(?:y|ies)\b/g, 'capabilit').replace(/parent(?:ing|al|s)?\b/g, 'parent').replace(/coach(?:ing|es)?\b/g, 'coach').replace(/\b([a-z]{4,})s\b/g, '$1');
const normalize = (value: string) => englishStem(value.normalize('NFKC')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function topicFromQuestion(value: string): string {
  return clean(value.split('[검색 참고자료')[0])
    .replace(/^(?:(?:you|user|사용자|질문)\s*[:：]?\s+)+/i, '')
    .replace(/(?:에\s*대(?:해서|해|하여|한)|에\s*관(?:해서|해|하여|한))\s*.*$/s, '')
    .replace(/(?:의\s+)?(?:개념과\s*요인|개념|정의|주요\s*요인)(?:을|를|과|와|에|은|는|\s).*$/s, '')
    .replace(/\s+(?:설명|작성|정리|검색|찾아|알려|분석|비교)(?:해줘|해주세요|해주십시오|줘|주세요|해줘요|해줘라|해주시기|해주기|하라|해라)[\s\S]*$/, '')
    .replace(/^(?:please\s+)?(?:explain|describe|summarize|find|search(?: for)?)\s+/i, '')
    .replace(/^(?:the\s+)?(?:concepts?|definitions?|factors?)(?:\s+and\s+(?:concepts?|factors?))?\s+of\s+/i, '')
    .replace(/[?!.,。]+$/g, '').trim().slice(0, 250);
}
function tokens(topic: string): string[] {
  const segmented = topic.replace(new RegExp(Object.keys(vocabulary).sort((a, b) => b.length - a.length).join('|'), 'g'), word => ` ${word} `);
  return [...new Set((segmented.match(/[\p{L}\p{N}]+/gu) || []).map(t => t.replace(/([가-힣]{2,})(?:에서|으로|의|은|는|을|를|과|와)$/u, '$1')).filter(t => t.length > 1 && !stopWords.has(t.toLowerCase()) && !/^(?:대한|관련|연구|논문|요인|개념|정의|대해서)$/.test(t)))].slice(0, 8);
}
export async function planQuery(input: string, translate?: QueryTranslator): Promise<QueryPlan> {
  const topic = topicFromQuestion(input);
  if (!topic) throw new Error('검색할 핵심 주제나 키워드를 입력하세요.');
  const terms = tokens(topic);
  let english = '';
  let groups = terms.map(t => [t, ...(vocabulary[t] || [])]);
  if (/[가-힣]/.test(topic)) {
    if (terms.length && terms.every(t => vocabulary[t] || /^[a-z0-9-]+$/i.test(t))) {
      english = terms.map(t => vocabulary[t]?.[0] || t).join(' ');
    } else if (translate) {
      try {
        const raw = (await translate(topic)).replace(/<think>[\s\S]*?<\/think>/gi, '');
        const data = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] || '{}');
        if (Array.isArray(data.concepts)) {
          const translated = data.concepts.filter((c: any) => typeof c.original === 'string' && topic.includes(c.original) && typeof c.english === 'string' && /^[a-z][a-z\s-]{1,70}$/i.test(c.english));
          if (translated.length > 0 && translated.length <= 6 && terms.every(term => translated.some((c: any) => c.original.includes(term)))) {
            groups = translated.map((c: any) => [c.original, c.english]);
            english = translated.map((c: any) => c.english).join(' ');
          }
        }
      } catch { /* Keep the original topic when a local model cannot produce a valid translation. */ }
    }
  }
  const adjacent = terms.flatMap((term, i) => i < terms.length - 1 && topic.includes(term + terms[i + 1]) ? [[i, i + 1]] : []);
  return { topic, english, groups, adjacent: groups.length === terms.length ? adjacent : [] };
}
function groupMatches(text: string, alternatives: string[]): boolean {
  return alternatives.some(term => {
    const words = normalize(term).split(' ').filter(Boolean);
    return words.length > 0 && words.every(word => /[가-힣]/.test(word) ? text.replace(/ /g, '').includes(word) : (` ${text} `).includes(` ${word} `));
  });
}
export function rankRelevant(records: SearchRecord[], plan: QueryPlan): SearchRecord[] {
  if (!plan.groups.length) return [];
  return mergeResults(records).map(record => {
    const title = normalize(record.title);
    const body = normalize(record.title + ' ' + record.abstract);
    const words = body.split(' ');
    const linked = plan.adjacent.every(pair => words.some((_, i) => pair.every(index => groupMatches(words.slice(i, i + 7).join(' '), plan.groups[index]))));
    const relevant = linked && plan.groups.every(group => groupMatches(body, group));
    const score = plan.groups.reduce((sum, group) => sum + (groupMatches(title, group) ? 3 : 0), 0) + (record.abstract ? 1 : 0);
    return { record, relevant, score };
  }).filter(x => x.relevant).sort((a, b) => b.score - a.score).map(x => x.record);
}
export async function academicSearch(input: string, providers: Provider[], translate?: QueryTranslator, searcher = search) {
  const plan = await planQuery(input, translate);
  const queries = [...new Set([plan.topic, plan.english].filter(Boolean))];
  const responses = await Promise.all(providers.map(async provider => {
    const records: SearchRecord[] = []; const warnings: string[] = [];
    for (const query of provider === 'arxiv' ? [plan.english || plan.topic] : queries) {
      try { records.push(...await searcher(provider, query)); }
      catch (error) { warnings.push(`${provider}: ${String(error)}`); }
    }
    return { records, warnings };
  }));
  const raw: SearchRecord[] = []; const warnings: string[] = [];
  responses.forEach(response => { raw.push(...response.records); warnings.push(...response.warnings); });
  if (/[가-힣]/.test(plan.topic) && !plan.english) warnings.push('영문 검색어를 만들지 못해 한국어 핵심어로만 검색했습니다. 필요하면 영문 핵심어를 직접 입력하세요.');
  const records = rankRelevant(raw, plan);
  const excluded = mergeResults(raw).length - records.length;
  if (excluded > 0) warnings.push(`주제 일치가 확인되지 않은 ${excluded}개 자료를 제외했습니다.`);
  return { records, warnings: [...new Set(warnings)], query: queries.join(' / '), plan };
}
