import React, { useState } from 'react';
import { IMPORT_CODE_SELECTION, replaceCodeSelection } from '../features/chatHistory/codeSelection';
import type { SelectionEditResult as EditResult } from '../tools/selectionAgent';

export default function SelectionEditResult({ result, disabled }: { result: EditResult; disabled?: boolean }) {
  const [status, setStatus] = useState('');
  const [undone, setUndone] = useState(false);
  return <div className="code-selection-attachment" role="group" aria-label="원문 수정 에이전트 결과">
    <strong>{result.status === 'applied' ? '원문 수정 완료' : '원문 수정 미적용'} · {result.name}</strong>
    <span>{result.detail}</span>
    {result.undoSelection && !undone && <button type="button" className="btn btn--ghost" disabled={disabled} onClick={async () => {
      try {
        await replaceCodeSelection(result.undoSelection!, '', { action: 'undo' });
        window.dispatchEvent(new CustomEvent(IMPORT_CODE_SELECTION, { detail: result.undoSelection }));
        setUndone(true); setStatus('원문 수정 전으로 되돌렸습니다. 같은 영역에 다시 수정 요청할 수 있습니다.');
      }
      catch (error) { setStatus(String(error)); }
    }}>에이전트 수정 되돌리기</button>}
    {status && <span role="status">{status}</span>}
  </div>;
}
