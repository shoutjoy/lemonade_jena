import React, { useState } from 'react';
import type { CodeSelection } from '../features/chatHistory/codeSelection';
import { saveDownload } from '../features/chatHistory/generatedFiles';
import './CodeSelectionAttachment.css';

export default function CodeSelectionAttachment({ selection, onRemove }: { selection: CodeSelection; onRemove?: () => void }) {
  const [status, setStatus] = useState('');
  return <div className="code-selection-attachment" role="group" aria-label="선택 코드 압축 첨부">
    <span>{selection.name} · {selection.startLine}~{selection.endLine}줄 · {selection.bytes.toLocaleString()} → {selection.compressedBytes.toLocaleString()} bytes (gzip)</span>
    <button type="button" className="btn btn--ghost" onClick={async () => {
      try { setStatus(await saveDownload(`${selection.name.split('/').pop()}.selection.gz`, Uint8Array.from(atob(selection.gzip), character => character.charCodeAt(0)))); }
      catch (error) { setStatus(String(error)); }
    }}>압축 파일 저장</button>
    {onRemove && <button type="button" className="btn btn--ghost" onClick={onRemove}>코드 첨부 제거</button>}
    <small>{onRemove ? '선택한 코드만 이번 요청에 전달합니다. 수정할 내용을 입력하세요.' : '선택 영역을 압축 보관했습니다.'}</small>
    {status && <span role="status">{status}</span>}
  </div>;
}
