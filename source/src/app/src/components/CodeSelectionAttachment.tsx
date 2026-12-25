import React, { useState } from 'react';
import type { CodeSelection } from '../features/chatHistory/codeSelection';
import { saveDownload } from '../features/chatHistory/generatedFiles';
import './CodeSelectionAttachment.css';

export default function CodeSelectionAttachment({ selection, onRemove }: { selection: CodeSelection; onRemove?: () => void }) {
  const [status, setStatus] = useState('');
  return <div className="code-selection-attachment" role="group" aria-label="선택 코드 압축 첨부">
    {onRemove && <strong>원문 수정 에이전트</strong>}
    <span>{selection.name} · {selection.startLine}~{selection.endLine}줄 · {selection.bytes.toLocaleString()} → {selection.compressedBytes.toLocaleString()} bytes (gzip)</span>
    <button type="button" className="btn btn--ghost" onClick={async () => {
      try { setStatus(await saveDownload(`${selection.name.split('/').pop()}.selection.gz`, Uint8Array.from(atob(selection.gzip), character => character.charCodeAt(0)))); }
      catch (error) { setStatus(String(error)); }
    }}>압축 파일 저장</button>
    {onRemove && <button type="button" className="btn btn--ghost" onClick={onRemove}>코드 첨부 제거</button>}
    <small>{onRemove ? '원문 수정 에이전트 · 요청을 보내면 이 영역을 직접 수정합니다. 새 파일을 만들지 않습니다.' : '원문 수정 대상으로 가져온 영역입니다.'}</small>
    {status && <span role="status">{status}</span>}
  </div>;
}
