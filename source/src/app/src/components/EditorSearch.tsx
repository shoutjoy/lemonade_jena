import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorEdit } from '../features/chatHistory/editorCommands';

interface Props {
  content: string;
  editor: React.RefObject<HTMLTextAreaElement | null>;
  replace: boolean;
  seed: string;
  request: number;
  locked: boolean;
  onEdit: (edit: EditorEdit) => void;
  onClose: () => void;
}

export default function EditorSearch({ content, editor, replace, seed, request, locked, onEdit, onClose }: Props) {
  const [query, setQuery] = useState(seed);
  const [replacement, setReplacement] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [selected, setSelected] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const text = content.replace(/\r\n/g, '\n');
  const pattern = useMemo(() => query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'g' : 'gi') : null, [query, matchCase]);
  const matches = useMemo(() => pattern ? Array.from(text.matchAll(pattern), match => match.index!) : [], [text, pattern]);
  useEffect(() => {
    if (seed) setQuery(seed);
    input.current?.focus(); input.current?.select();
  }, [request]);
  const close = () => { onClose(); editor.current?.focus(); };
  const navigate = (backward = false) => {
    const target = editor.current;
    if (!target || !matches.length) return;
    const index = backward
      ? matches.reduce((found, offset, index) => offset < target.selectionStart ? index : found, -1)
      : matches.findIndex(offset => offset >= target.selectionEnd && (target.selectionStart !== target.selectionEnd || offset !== target.selectionStart || selected !== offset));
    const offset = matches[index < 0 ? backward ? matches.length - 1 : 0 : index];
    target.setSelectionRange(offset, offset + query.length);
    const lineHeight = parseFloat(getComputedStyle(target).lineHeight) || 20;
    target.scrollTop = Math.max(0, (text.slice(0, offset).split('\n').length - 1) * lineHeight - target.clientHeight / 2);
    target.dispatchEvent(new Event('scroll'));
    setSelected(offset);
  };
  return <div className="code-workspace__search" role="search" aria-label="현재 파일 찾기 및 바꾸기" onKeyDown={event => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); navigate(event.shiftKey); }
  }}>
    <div>
      <input ref={input} aria-label="찾을 내용" placeholder="찾을 내용" value={query} onChange={event => { setQuery(event.target.value); setSelected(-1); }} />
      <label><input type="checkbox" checked={matchCase} onChange={event => setMatchCase(event.target.checked)} />대소문자 구분</label>
      <output aria-live="polite">{query ? matches.length ? `${matches.indexOf(selected) + 1} / ${matches.length}개` : '결과 없음' : '검색어 입력'}</output>
      <button type="button" className="btn btn--ghost" disabled={!matches.length} onClick={() => navigate(true)} aria-label="이전 결과" title="Shift+Enter">↑</button>
      <button type="button" className="btn btn--ghost" disabled={!matches.length} onClick={() => navigate()} aria-label="다음 결과" title="Enter">↓</button>
      <button type="button" className="btn btn--ghost" onClick={close} aria-label="찾기 닫기">×</button>
    </div>
    {replace && <div>
      <input aria-label="바꿀 내용" placeholder="바꿀 내용" value={replacement} onChange={event => setReplacement(event.target.value)} />
      <button type="button" className="btn btn--ghost" disabled={locked || !matches.length} onClick={() => {
        const target = editor.current;
        if (!target) return;
        const offset = matches.includes(target.selectionStart) && target.selectionEnd === target.selectionStart + query.length
          ? target.selectionStart : matches.find(offset => offset >= target.selectionStart) ?? matches[0];
        onEdit({ content: text.slice(0, offset) + replacement + text.slice(offset + query.length), start: offset, end: offset + replacement.length });
        setSelected(-1);
      }}>바꾸기</button>
      <button type="button" className="btn btn--ghost" disabled={locked || !matches.length} onClick={() => {
        if (pattern) onEdit({ content: text.replace(pattern, () => replacement), start: 0, end: 0 });
        setSelected(-1);
      }}>모두 바꾸기</button>
    </div>}
  </div>;
}
