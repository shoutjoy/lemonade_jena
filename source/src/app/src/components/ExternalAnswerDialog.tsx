import { WrappedPre } from './WordWrap';
import React, { useEffect, useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import type { ExternalTarget } from '../features/chatHistory/externalOutput';

interface Props {
  content: string;
  target?: ExternalTarget;
  busy: boolean;
  captureSeconds: number;
  status: string;
  onReserve(): void;
  onSend(): void;
  onClose(): void;
}

export default function ExternalAnswerDialog({ content, target, busy, captureSeconds, status, onReserve, onSend, onClose }: Props) {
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
      <p>선택한 답변 · {content.length.toLocaleString()}자</p>
      <WrappedPre className="external-answer-dialog__preview" aria-label="전송할 답변 미리보기">{content.slice(0, 400)}{content.length > 400 ? '\n…' : ''}</WrappedPre>
      <ol className="external-answer-dialog__steps">
        <li>아래 ① 버튼을 누르고 5초 안에 외부 문서의 글을 넣을 곳을 클릭하세요. 마우스를 그대로 두면 앱으로 돌아옵니다.</li>
        <li>대상 창을 확인하고 ② 버튼을 누르세요. 지정한 P1에 이 답변이 입력됩니다.</li>
      </ol>
      <button type="button" className="btn btn--ghost" disabled={busy} onClick={onReserve}>{captureSeconds > 0 ? `지정까지 ${captureSeconds}초 · 외부 문서를 클릭하세요` : '① 외부 문서 입력 지점 지정 (5초)'}</button>
      {target ? <div className="composer__external-point"><strong>P1 준비 · {target.title}</strong><span>지정한 지점: 가로 {target.x}, 세로 {target.y}</span></div> : <p>전송 전에 외부 입력 지점을 지정하세요. 한 번 전송한 지점은 다시 지정해야 합니다.</p>}
      <p className="external-answer-dialog__rules">일반 텍스트로 입력합니다. 지정 후 문서를 스크롤·확대·수정하지 마세요. 전송 중 다른 창으로 이동하면 입력을 중단합니다. 답변은 내부에도 저장되며, 외부 문서의 파일 저장은 해당 앱에서 Ctrl+S로 합니다.</p>
      {status && <p role="status" aria-live="polite">{status}</p>}
      <div className="external-answer-dialog__actions"><button type="button" className="btn btn--ghost" disabled={busy} onClick={onClose}>닫기</button><button type="button" className="btn btn--primary" disabled={busy || !target} onClick={onSend}>② 이 답변을 외부 문서에 보내기</button></div>
    </div>
  </div>;
}
