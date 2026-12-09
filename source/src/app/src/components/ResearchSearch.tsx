import React, { useEffect, useRef, useState } from 'react';
import { formatContext, search, type Provider, type WebProvider, type SearchRecord } from '../features/research/search';
import '../styles/research-search.css';
import type { ResearchOptions } from '../features/research/automaticResearch';
import { academicSearch, topicFromQuestion, type QueryTranslator } from '../features/research/query';

export default function ResearchSearch({ draft, disabled, onAdd, automatic, onAutomaticChange, translateQuery, toolbarExtra }: { draft: string; disabled: boolean; onAdd: (text: string) => void; automatic: ResearchOptions; onAutomaticChange: (options: ResearchOptions) => void; translateQuery?: QueryTranslator; toolbarExtra?: React.ReactNode }) {
  const [mode, setMode] = useState<'academic' | 'web' | null>(null);
  const [query, setQuery] = useState('');
  const [provider, setProvider] = useState('all');
  const [results, setResults] = useState<SearchRecord[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [resultQuery, setResultQuery] = useState('');
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  function open(next: 'academic' | 'web') {
    generation.current++; setBusy(false); setMode(mode === next ? null : next);
    setQuery(topicFromQuestion(draft)); setResults([]); setSelected([]); setErrors([]); setCompleted(false);
  }
  async function run() {
    const id = ++generation.current;
    setBusy(true); setErrors([]); setResults([]); setSelected([]); setCompleted(false);
    try {
      const result = mode === 'web'
        ? { records: await search(automatic.webProvider === 'duckduckgo' ? 'duckduckgo' : 'bing', topicFromQuestion(query)), query: topicFromQuestion(query), warnings: [] }
        : await academicSearch(query, provider === 'all' ? ['openalex', 'crossref', 'arxiv'] : [provider as Provider], translateQuery);
      if (generation.current !== id) return;
      setResults(result.records); setResultQuery(result.query); setErrors(result.warnings);
    } catch (error) { if (generation.current === id) setErrors([String(error)]); }
    finally { if (generation.current === id) { setBusy(false); setCompleted(true); } }
  }
  async function external(base: string) {
    const url = base + encodeURIComponent(query.trim());
    try {
      if (window.__TAURI_INTERNALS__) { const { openUrl } = await import('@tauri-apps/plugin-opener'); await openUrl(url); }
      else window.open(url, '_blank', 'noopener,noreferrer');
    } catch (error) { setErrors(e => [...e, `브라우저 열기 실패: ${String(error)}`]); }
  }
  return <section className="research-search" aria-label="검색 자료 추가">
    <div className="research-search__toolbar">
      <div className="research-search__toggle"><button type="button" className="btn btn--ghost" disabled={disabled} aria-expanded={mode === 'academic'} onClick={() => open('academic')}>학술검색</button><label><input type="checkbox" aria-label="학술검색 자동 참고" checked={automatic.academic} disabled={disabled} onChange={e => onAutomaticChange({ ...automatic, academic: e.target.checked })} />자동 참고</label></div>
      <div className="research-search__toggle"><button type="button" className="btn btn--ghost" disabled={disabled} aria-expanded={mode === 'web'} onClick={() => open('web')}>웹검색</button><select aria-label="웹 검색엔진" value={automatic.webProvider || 'bing'} disabled={disabled || busy} onChange={e => { generation.current++; setResults([]); setSelected([]); setErrors([]); setCompleted(false); onAutomaticChange({ ...automatic, webProvider: e.target.value as WebProvider }); }}><option value="bing">Bing</option><option value="duckduckgo">DuckDuckGo</option></select><label><input type="checkbox" aria-label="웹검색 자동 참고" checked={automatic.web} disabled={disabled} onChange={e => onAutomaticChange({ ...automatic, web: e.target.checked })} />자동 참고</label></div>
      {toolbarExtra}
    </div>
    {mode && <div className="research-search__panel">
      <div className="research-search__row"><strong>{mode === 'academic' ? '논문·초록 검색' : '웹 검색 결과 가져오기'}</strong><button type="button" className="btn btn--ghost" onClick={() => { generation.current++; setBusy(false); setMode(null); }}>닫기</button></div>
      <div className="research-search__row">
        <input aria-label="검색어" placeholder="검색 키워드 (영문 키워드도 함께 시도해 보세요)" maxLength={500} value={query} disabled={busy} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); if (query.trim() && !busy) void run(); } }} />
        {mode === 'academic' && <select aria-label="학술 검색원" value={provider} disabled={busy} onChange={e => setProvider(e.target.value)}><option value="all">통합검색</option><option value="openalex">OpenAlex</option><option value="crossref">Crossref</option><option value="arxiv">arXiv</option></select>}
        <button type="button" className="btn" disabled={busy || !query.trim() || disabled} onClick={() => void run()}>{busy ? '검색 중…' : '검색'}</button>
      </div>
      <div className="research-search__row">
        <button type="button" className="btn btn--ghost" disabled={!query.trim()} onClick={() => external('https://duckduckgo.com/?q=')}>DuckDuckGo 열기 ↗</button>
        <button type="button" className="btn btn--ghost" disabled={!query.trim()} onClick={() => external('https://scholar.google.com/scholar?q=')}>Google Scholar 열기 ↗</button>
        <button type="button" className="btn btn--ghost" disabled={!query.trim()} onClick={() => external('https://www.google.com/search?q=')}>Google 열기 ↗</button>
        <button type="button" className="btn btn--ghost" disabled={!query.trim()} onClick={() => external('https://www.bing.com/search?q=')}>Bing 열기 ↗</button>
      </div>
      {mode === 'web' && <small>검색엔진: {automatic.webProvider === 'duckduckgo' ? 'DuckDuckGo' : 'Bing'} · 자동 검색 제한 시 아래 브라우저 열기를 이용하세요.</small>}
      <small>선택한 결과를 질문에 첨부합니다. 초록·웹 요약만 포함하며, 논문 본문은 가져오지 않습니다.</small>
      {errors.map((error, i) => <p role="alert" key={i}>{error}</p>)}
      <div role="status">{busy ? '검색어를 정리하고 주제에 맞는 자료를 찾고 있습니다…' : completed ? `${results.length}개 결과 · ${selected.length}/8개 선택${results.length === 0 ? ' · 주제에 맞는 자료를 찾지 못했습니다. 핵심 검색어를 바꿔 보세요.' : ''}` : ''}</div>
      {completed && resultQuery && <small>실제 검색어: {resultQuery}</small>}
      <div className="research-search__results">{results.map((r, i) => <article key={i}>
        <label><input type="checkbox" checked={selected.includes(i)} disabled={disabled || (!selected.includes(i) && selected.length >= 8)} onChange={() => setSelected(s => s.includes(i) ? s.filter(n => n !== i) : [...s, i])} /><strong>{r.title}</strong></label>
        <small>{r.source} · {r.year || '연도 미제공'} · {r.authors || '저자 미제공'}</small>
        <p>{r.abstract || '초록이 제공되지 않았습니다.'}</p>
        {r.url && <a href={r.url} target="_blank" rel="noopener noreferrer">원문·출처 열기 ↗</a>}
      </article>)}</div>
      {results.length > 0 && <button type="button" className="btn" disabled={!selected.length || disabled} onClick={() => { onAdd(formatContext(selected.map(i => results[i]), resultQuery)); setMode(null); }}>선택한 {selected.length}개를 질문에 첨부</button>}
    </div>}
  </section>;
}
