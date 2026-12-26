import React, { useCallback, useEffect, useState } from 'react';
import { BRIDGE_CHANGED, bindBridgeTarget, bridgeStatus, controlBridgeSession, discoverBridgeTargets, loadBridgeBinding, openBridgeExtension, saveBridgeBinding, selectBridgeTxt, selectBridgeFile, unbindBridge, type BridgeBinding, type BridgeProgress, type BridgeTarget } from '../features/chatHistory/documentBridge';
import type { BridgeFormat } from '../features/chatHistory/bridgeFormatting';

export default function DocumentBridgePanel({ binding, onBindingChange, format, onFormatChange, busy = false }: {
  binding?: BridgeBinding; onBindingChange(binding?: BridgeBinding): void; format: BridgeFormat; onFormatChange(format: BridgeFormat): void; busy?: boolean;
}) {
  const [kind, setKind] = useState(binding?.kind || 'hwp');
  const [targets, setTargets] = useState<BridgeTarget[]>([]);
  const [selected, setSelected] = useState('');
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState('문서를 열고 원하는 위치에 커서를 놓은 뒤 대상을 선택해 연결하세요. 앱으로 돌아와도 문서의 커서 위치를 API로 읽습니다.');
  const [bindings, setBindings] = useState<BridgeBinding[]>([]);
  const [sessions, setSessions] = useState<BridgeProgress[]>([]);
  const refresh = useCallback(async () => {
    try {
      const state = await bridgeStatus(); setBindings(state.bindings); setSessions(state.sessions);
      const saved = binding || loadBridgeBinding();
      if (saved) {
        const live = state.bindings.find(item => item.id === saved.id);
        if (live && !binding) onBindingChange(live);
        else if (!live && binding) { onBindingChange(undefined); saveBridgeBinding(); setStatus('브릿지 연결이 종료되었습니다. 대상 문서를 다시 연결하세요. 내부 전송 기록은 보관됩니다.'); }
      }
    } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); }
  }, [binding?.id, onBindingChange]);
  useEffect(() => {
    void refresh(); const timer = window.setInterval(() => void refresh(), 2500);
    const changed = () => void refresh(); window.addEventListener(BRIDGE_CHANGED, changed);
    return () => { window.clearInterval(timer); window.removeEventListener(BRIDGE_CHANGED, changed); };
  }, [refresh]);
  const task = async (run: () => Promise<void>) => { setWorking(true); try { await run(); } catch (error) { setStatus(error instanceof Error ? error.message : String(error)); } finally { setWorking(false); void refresh(); } };
  useEffect(() => {
    if (kind === 'txt') return;
    let disposed = false;
    setWorking(true);
    discoverBridgeTargets(kind).then(result => {
      if (disposed) return;
      setTargets(result.targets); setSelected(result.targets.find(item => item.supported)?.id || '');
      setStatus(result.errors.map(item => item.error).join(' · ') || (result.targets.length ? '문서가 표시되었습니다. 대상을 확인하고 ‘작성 위치 연결’을 누르세요.' : '열린 대상이 없습니다. 대상 앱에서 문서를 연 뒤 새로 고치세요.'));
    }).catch(error => { if (!disposed) setStatus(String(error)); }).finally(() => { if (!disposed) setWorking(false); });
    return () => { disposed = true; };
  }, [kind]);
  const choose = (value?: BridgeBinding) => { saveBridgeBinding(value); onBindingChange(value); };
  const stateLabel: Record<string, string> = { streaming: '전송 중', paused: '일시 중지', conflict: '문서 수정 감지 · 중지됨', uncertain: '반영 결과 확인 필요', ready: '준비됨', complete: '완료', cancelled: '중지됨' };
  const active = sessions.find(session => session.bindingId === binding?.id);
  return <section className="document-bridge-panel" aria-label="문서 브릿지 연결">
    <div className="document-bridge-panel__row"><button type="button" className="btn bridge-action" disabled={working || busy || !!active} onClick={() => void task(async () => {
      const result = await selectBridgeFile();
      if (result) { setKind(result.kind); choose(result); setStatus(result.kind === 'txt' ? 'TXT 파일에 직접 기록합니다.' : '파일을 화면 없이 불러왔습니다. 기존 본문 끝에 작성하며 답변 완료 시 원본 파일에 저장합니다. 원본 백업도 만들었습니다.'); }
    })}>파일 불러와서 작성</button><span>HWP · HWPX · DOCX · TXT</span></div>
    <p className="external-answer-dialog__rules">대상 앱에서 파일을 미리 열 필요가 없습니다. 아래 목록은 이미 열린 문서에 연결할 때 사용합니다.</p>
    <p><strong>1. 문서 선택 → 2. 작성 위치 연결</strong></p>
    <p>문서 안의 <strong>AI 작성 영역</strong>에 연결합니다. 한 번 연결하면 다음 답변에도 이어 쓰며, 다른 창으로 이동해도 연결을 유지합니다.</p>
    <div className="document-bridge-panel__row">
      <label>대상 종류 <select aria-label="브릿지 대상 종류" value={kind} disabled={working || busy} onChange={event => { setKind(event.target.value); setTargets([]); setSelected(''); }}>
        <option value="hwp">한글 HWP/HWPX</option><option value="word">Word DOCX</option><option value="notepad">열린 메모장</option><option value="txt">TXT 파일에 기록</option><option value="web">웹 입력 칸</option>
      </select></label>
      {kind === 'txt' ? <button type="button" className="btn btn--ghost" disabled={working || busy} onClick={() => void task(async () => { const result = await selectBridgeTxt(); if (result) { choose(result); setStatus('UTF-8 TXT 파일에 연결했습니다. 열린 메모장 화면 갱신과는 별도입니다.'); } })}>TXT 파일 선택</button> : <button type="button" className="btn btn--ghost" disabled={working || busy} onClick={() => void task(async () => {
        const result = await discoverBridgeTargets(kind); setTargets(result.targets); setSelected(result.targets.find(item => item.supported)?.id || '');
        setStatus(result.errors.map(item => item.error).join(' · ') || (result.targets.length ? '대상을 선택하고 ‘작성 위치 연결’을 누르세요.' : kind === 'web' ? '브라우저 확장에서 입력 칸을 연결한 뒤 새로 고치세요.' : '열린 문서가 없습니다. 대상 앱에서 문서를 연 뒤 새로 고치세요.'));
      })}>열린 대상 새로 고침</button>}
    </div>
    {kind !== 'txt' && <div className="document-bridge-panel__row"><select aria-label="브릿지 연결 대상" value={selected} disabled={working || busy} onChange={event => setSelected(event.target.value)}><option value="">대상 선택</option>{targets.map(target => <option key={target.id} value={target.id}>{target.title}{target.supported ? '' : ' · 미지원'}</option>)}</select>
      <button type="button" className="btn btn--ghost" disabled={working || busy || !selected || !targets.find(item => item.id === selected)?.supported} onClick={() => void task(async () => { const target = targets.find(item => item.id === selected)!; const result = await bindBridgeTarget(target); choose(result); setStatus('작성 영역을 연결했습니다. 이제 앱에서 질문하거나 선택한 답변을 보내세요.'); })}>작성 위치 연결</button></div>}
    {targets.find(item => item.id === selected)?.reason && <p>{targets.find(item => item.id === selected)?.reason}</p>}
    {kind === 'web' && <details><summary>브라우저 확장 연결 방법</summary><p>Chrome/Edge 확장 관리에서 개발자 모드를 켜고 확장 폴더를 로드하세요. 확장 아이콘을 눌러 ‘이 페이지 연결 도우미 켜기’를 선택하고, 웹 입력 칸을 클릭한 뒤 표시되는 ‘Lemonade 연결’을 누릅니다. 일반 input/textarea/contenteditable부터 지원하며 웹오피스와 전용 편집기는 별도 검증이 필요합니다. 제출 버튼은 누르지 않습니다.</p><button type="button" className="btn btn--ghost" onClick={() => void task(async () => { await openBridgeExtension(); })}>확장 폴더 열기</button></details>}
    {bindings.length > 0 && <label>연결된 작성 영역 <select aria-label="연결된 작성 영역" value={binding?.id || ''} disabled={working || busy} onChange={event => choose(bindings.find(item => item.id === event.target.value))}><option value="">선택 안 함</option>{bindings.map(item => <option key={item.id} value={item.id}>{item.title} · {item.kind}</option>)}</select></label>}
    {binding && <div className="composer__external-point"><strong>연결됨 · {binding.title}</strong><span>{binding.anchor} · {binding.background ? (binding.kind === 'txt' ? '파일 직접 기록' : '백그라운드 문서 작성') : '열린 문서/입력 칸 직접 연결'}</span><button type="button" className="btn btn--ghost" disabled={working || busy || !!active} onClick={() => void task(async () => { await unbindBridge(binding.id); choose(undefined); setStatus('연결을 해제했습니다. 이미 입력한 내용은 남아 있습니다.'); })}>연결 해제</button></div>}
    {binding?.background && <div className="document-bridge-panel__file"><strong>{binding.kind === 'txt' ? '파일에 직접 기록' : '문서 화면 없이 작성 · 답변 완료 시 저장'}</strong><p>{binding.filePath}</p>{binding.backupPath && <details><summary>원본 백업 위치</summary><p>{binding.backupPath}</p></details>}<p>기존 본문 뒤에 이어 씁니다. 다른 프로그램이 원본을 수정하면 덮어쓰지 않고 중지합니다.{binding.kind !== 'txt' ? ' 작성 도중 중지한 답변은 내부 기록에 보관되며 원본 파일에는 완료된 답변만 저장합니다.' : ''}</p></div>}
    <label>출력 형식 <select aria-label="브릿지 출력 형식" value={format} disabled={!!active || busy} onChange={event => onFormatChange(event.target.value as BridgeFormat)}><option value="rich">문서 서식 · 지원 대상만</option><option value="plain">일반 텍스트</option><option value="md">MD 원문</option></select></label>
    {active && <div className="document-bridge-panel__progress"><p>외부 전송: {stateLabel[active.state] || active.state} · {active.characters.toLocaleString()}자 반영{active.error ? ` · ${active.error}` : ''}</p>
      <button type="button" className="btn btn--ghost" disabled={working || !['streaming', 'paused'].includes(active.state)} onClick={() => void task(async () => { await controlBridgeSession(active, active.state === 'paused' ? 'resume' : 'pause'); })}>{active.state === 'paused' ? '전송 재개' : '전송 일시 중지'}</button>
      <button type="button" className="btn btn--ghost" disabled={working} onClick={() => void task(async () => { await controlBridgeSession(active, 'cancel'); setStatus('외부 전송을 중지했습니다. 내부 답변과 이미 입력한 문서는 유지됩니다.'); })}>외부 전송 중지</button>
      {active.transport && <details><summary>전송 방식 확인</summary><p>{active.transport} · 클립보드 붙여넣기 사용 안 함</p><p>새 글자 추가 {active.appendWrites || 0}회 · 내용 정정 {active.replacementWrites || 0}회 · 실제 입력 {(active.writtenCharacters || 0).toLocaleString()}자</p></details>}
    </div>}
    <p className="external-answer-dialog__rules">작성 영역을 직접 수정하거나 문서·탭·페이지를 닫으면 전송을 중지합니다. 문서 반영과 파일 저장은 별개입니다. TXT·메모장·일반 웹 입력 칸은 텍스트로 기록합니다.</p>
    <p className="external-answer-dialog__rules">실시간 작성은 새 글자만 이어 쓰며, 문서 서식 모드의 Markdown 기호는 완료 시 한 번 서식으로 바뀝니다.</p>
    <p role="status">{working ? '문서 브릿지 처리 중…' : status}</p>
  </section>;
}
