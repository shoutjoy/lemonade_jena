import { WrappedPre } from './WordWrap';
import React, { useEffect, useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import DocumentBridgePanel from './DocumentBridgePanel';
import type { BridgeBinding } from '../features/chatHistory/documentBridge';
import type { BridgeFormat } from '../features/chatHistory/bridgeFormatting';

interface Props {
  content: string;
  binding?: BridgeBinding;
  onBindingChange(binding?: BridgeBinding): void;
  format: BridgeFormat;
  onFormatChange(format: BridgeFormat): void;
  busy: boolean;
  status: string;
  onSend(): void;
  onEnableLive(): void;
  onClose(): void;
}

export default function ExternalAnswerDialog({ content, binding, onBindingChange, busy, format, onFormatChange, status, onSend, onEnableLive, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => () => { if (previousFocus.current?.isConnected) previousFocus.current.focus(); }, []);
  useFocusTrap(ref, true);
  return <div className="external-answer-overlay" onClick={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div ref={ref} className="external-answer-dialog" role="dialog" aria-modal="true" aria-labelledby="external-answer-title" aria-describedby="external-answer-help" aria-busy={busy} onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); if (!busy) onClose(); }
    }}>
      <h2 id="external-answer-title">이 답변을 외부 문서에 넣기</h2>
      <p id="external-answer-help">한글·Word·메모장이나 웹 입력 칸으로 선택한 답변을 보냅니다. 앱 내부 파일을 열 필요가 없습니다.</p>
      <p className="external-answer-dialog__guide">① 문서 선택·연결 → ② 지금 답변 보내기 또는 실시간 작성 켜기</p>
      <p>선택한 답변 · {content.length.toLocaleString()}자</p>
      <WrappedPre className="external-answer-dialog__preview" aria-label="전송할 답변 미리보기">{content.slice(0, 400)}{content.length > 400 ? '\n…' : ''}</WrappedPre>
      <DocumentBridgePanel binding={binding} onBindingChange={onBindingChange} format={format} onFormatChange={onFormatChange} busy={busy} />
      {!binding && <p className="external-answer-dialog__hint">아직 문서가 연결되지 않았습니다. 위에서 문서를 선택하고 ‘작성 위치 연결’을 누르면 보내기 버튼이 활성화됩니다.</p>}
      <p className="external-answer-dialog__rules">실시간 작성은 다음 질문의 답변부터 적용됩니다. 지금 선택한 답변만 보내려면 ‘지금 외부 문서에 넣기’를 누르세요.</p>
      {status && <p role="status" aria-live="polite">{status}</p>}
      <div className="external-answer-dialog__actions"><button type="button" className="btn btn--ghost" disabled={busy} onClick={onClose}>닫기</button><button type="button" className="btn btn--ghost" disabled={busy || !binding?.connected} onClick={onEnableLive}>외부 실시간 작성 켜기</button><button type="button" className="btn bridge-action" disabled={busy || !binding?.connected} onClick={onSend}>지금 외부 문서에 넣기</button></div>
    </div>
  </div>;
}
