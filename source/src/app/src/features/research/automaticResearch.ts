import { formatContext, mergeResults, search, type WebProvider } from './search';
import { academicSearch, topicFromQuestion, type QueryTranslator } from './query';

export interface ResearchOptions { academic: boolean; web: boolean; webProvider?: WebProvider }

export async function automaticResearch(text: string, options: ResearchOptions, searcher = search, translate?: QueryTranslator): Promise<{ context: string; warnings: string[] }> {
  if (!options.academic && !options.web) return { context: '', warnings: [] };
  const query = topicFromQuestion(text);
  if (!query) throw new Error('자동 검색에 사용할 질문을 입력하세요.');
  const responses = await Promise.allSettled([
    options.academic ? academicSearch(text, ['openalex', 'crossref', 'arxiv'], translate, searcher) : Promise.resolve(null),
    options.web ? searcher(options.webProvider === 'duckduckgo' ? 'duckduckgo' : 'bing', query) : Promise.resolve([]),
  ]);
  const warnings: string[] = [];
  const academicResponse = responses[0];
  const webResponse = responses[1];
  const academic = academicResponse.status === 'fulfilled' ? academicResponse.value : null;
  const papers = academic?.records || [];
  const web = webResponse.status === 'fulfilled' ? webResponse.value : [];
  if (academic) warnings.push(...academic.warnings);
  if (academicResponse.status === 'rejected') warnings.push(String(academicResponse.reason));
  if (webResponse.status === 'rejected') warnings.push(String(webResponse.reason));
  if (options.academic && !papers.length) warnings.push('학술검색 결과가 없습니다.');
  if (options.web && !web.length) warnings.push('웹검색 결과가 없습니다.');
  const records = [...papers.slice(0, options.web ? 4 : 6), ...mergeResults(web).slice(0, options.academic ? 4 : 6)];
  return { context: formatContext(records, academic?.query || query) + (warnings.length ? `\n[검색 제한: ${warnings.join(' / ')}]\n` : ''), warnings };
}
