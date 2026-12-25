import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ModelInfo } from '../api';
import { capabilityFromModelInfo } from '../modelCapabilities';
import { probeAgentModel, runCodingAgent, type AgentEvent } from '../features/agent/codingAgent';
import { useProject } from '../features/chatHistory/projectWorkspace';
import ProjectWorkspace from './ProjectWorkspace';
import { Icon } from './Icon';
import './CodingAgentView.css';

type Props = { isVisible: boolean; currentModel: string | null; serverModels: ModelInfo[]; onBusyChange: (busy: boolean) => void };
type PendingCommand = { command: string; resolve: (approved: boolean) => void };

export default function CodingAgentView({ isVisible, currentModel, serverModels, onBusyChange }: Props) {
  const project = useProject();
  const native = Boolean(window.__TAURI_INTERNALS__);
  const [model, setModel] = useState(currentModel || '');
  const [task, setTask] = useState('');
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [probe, setProbe] = useState('아직 검사하지 않았습니다. 실행 전 실제 도구 호출을 검사합니다.');
  const [pending, setPending] = useState<PendingCommand | null>(null);
  const controller = useRef<AbortController | null>(null);
  const approval = useRef<PendingCommand | null>(null);
  const mounted = useRef(true);
  const candidates = useMemo(() => serverModels.filter(item => capabilityFromModelInfo(item) === 'chat' && (item.downloaded === true || item.id === currentModel || item.id === model)), [serverModels, currentModel, model]);
  const choices = [...new Set([model, currentModel || '', ...candidates.map(item => item.id)].filter(Boolean))];
  const changes = events.filter(event => event.kind === 'change');

  useEffect(() => {
    if (!model && currentModel && !busy) setModel(currentModel);
  }, [currentModel, model, busy]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
      approval.current?.resolve(false);
      approval.current = null;
      onBusyChange(false);
    };
  }, [onBusyChange]);

  const append = (event: AgentEvent) => {
    if (mounted.current) setEvents(previous => [...previous, event]);
  };
  const stop = () => {
    controller.current?.abort();
    approval.current?.resolve(false);
    approval.current = null;
    setPending(null);
  };
  useEffect(() => { if (!isVisible) stop(); }, [isVisible]);
  const decide = (approved: boolean) => {
    approval.current?.resolve(approved);
    approval.current = null;
    setPending(null);
  };
  const start = async (checkOnly: boolean) => {
    if (controller.current || !model || !native || (!checkOnly && (!project || !task.trim()))) return;
    const active = new AbortController();
    controller.current = active;
    setBusy(true);
    onBusyChange(true);
    if (!checkOnly) setEvents([]);
    try {
      if (checkOnly) {
        setProbe('실제 모델의 구조화된 도구 호출과 결과 처리를 검사하고 있습니다…');
        const detail = await probeAgentModel(model, active.signal);
        if (!active.signal.aborted) setProbe(detail);
      } else if (project) {
        await runCodingAgent({ model, project, task: task.trim(), signal: active.signal, onEvent: append,
          approveCommand: command => new Promise<boolean>(resolve => {
            if (active.signal.aborted || !mounted.current) { resolve(false); return; }
            const item = { command, resolve };
            approval.current = item;
            setPending(item);
          }),
        });
      }
    } catch (error) {
      const text = active.signal.aborted ? '작업을 중지했습니다. 이미 저장한 파일은 유지됩니다.' : String(error);
      if (checkOnly && mounted.current) setProbe(text);
      else append({ kind: active.signal.aborted ? 'status' : 'error', text });
    } finally {
      approval.current?.resolve(false);
      approval.current = null;
      controller.current = null;
      if (mounted.current) { setBusy(false); setPending(null); }
      onBusyChange(false);
    }
  };

  return <section className="coding-agent" aria-labelledby="coding-agent-title">
    <header className="coding-agent__header">
      <span className="coding-agent__eyebrow"><Icon name="code" size={18} /> VIBE CODING</span>
      <h1 id="coding-agent-title">코딩 에이전트</h1>
      <p>만들고 싶은 기능을 적으세요. 에이전트가 프로젝트를 읽고 파일을 수정하며, 실행 결과를 확인해 다음 작업을 이어갑니다.</p>
    </header>
    {!native && <p role="alert" className="coding-agent__notice">로컬 파일 수정과 명령 실행은 Lemonade 데스크톱 앱에서 사용할 수 있습니다.</p>}
    <ProjectWorkspace disabled={busy} />
    <div className="coding-agent__model">
      <label htmlFor="coding-agent-model">작업 모델</label>
      <select id="coding-agent-model" value={model} disabled={busy} onChange={event => { setModel(event.target.value); setProbe('모델이 변경되었습니다. 다시 검사해 주세요.'); }}>
        <option value="">다운로드한 대화 모델 선택</option>
        {choices.map(name => <option value={name} key={name}>{name}</option>)}
      </select>
      <button className="btn btn--ghost" type="button" disabled={!native || busy || !model} onClick={() => void start(true)}>모델 도구 호출 검사</button>
      <p role="status">{probe}</p>
      <small>도구 호출 검사는 실행 호환성을 확인합니다. 코드 품질과 복잡한 작업 수행 능력까지 보장하지는 않습니다.</small>
    </div>
    <form onSubmit={event => { event.preventDefault(); void start(false); }}>
      <label htmlFor="coding-agent-task">작업 지시</label>
      <textarea id="coding-agent-task" value={task} disabled={busy} onChange={event => setTask(event.target.value)} placeholder="예: 이 프로젝트에 할 일 목록 화면을 만들고, 기존 테스트를 실행해 오류를 고쳐줘." rows={5} />
      <div className="coding-agent__actions">
        <button className="btn btn--primary" type="submit" disabled={!native || busy || !model || !project || !task.trim()}><Icon name="play" size={15} /> 작업 실행</button>
        <button className="btn btn--ghost" type="button" disabled={!busy} onClick={stop}><Icon name="stop" size={15} /> 중지</button>
        <span>{busy ? '작업 진행 중' : project ? `작업 폴더 · ${project.path}` : '먼저 프로젝트 폴더를 선택하세요.'}</span>
      </div>
      <p className="coding-agent__hint">파일 변경은 선택한 폴더에 바로 저장됩니다. 명령은 내용을 확인하고 승인한 뒤 실행됩니다.</p>
    </form>
    {pending && <section className="coding-agent__approval" aria-labelledby="coding-agent-approval-title" role="alert">
      <h2 id="coding-agent-approval-title">명령 실행 승인</h2>
      <p>시작 폴더: {project?.path}</p>
      <pre>{pending.command}</pre>
      <p>셸 명령은 현재 사용자 권한으로 실행되며 프로젝트 밖의 파일이나 네트워크에도 접근할 수 있습니다. 내용을 확인한 후 승인하세요.</p>
      <div className="coding-agent__actions"><button type="button" className="btn btn--primary" onClick={() => decide(true)}>이 명령 실행</button><button type="button" className="btn btn--ghost" onClick={() => decide(false)}>거절</button></div>
    </section>}
    <section className="coding-agent__timeline" aria-labelledby="coding-agent-timeline-title">
      <h2 id="coding-agent-timeline-title">작업 기록</h2>
      {events.length === 0 && <p className="coding-agent__empty">모델 검사, 파일 탐색, 수정, 실행 결과가 여기에 표시됩니다.</p>}
      <ol aria-live="polite" aria-relevant="additions">
        {events.map((event, index) => <li key={index} className={`coding-agent__event coding-agent__event--${event.kind}`}><strong>{event.kind === 'error' ? '오류' : event.kind === 'tool' ? '도구' : event.kind === 'change' ? '파일 변경' : event.kind === 'message' ? '에이전트' : '진행'}</strong><pre>{event.text}</pre></li>)}
      </ol>
    </section>
    {changes.length > 0 && <section className="coding-agent__changes" aria-labelledby="coding-agent-changes-title"><h2 id="coding-agent-changes-title">파일 변경 확인</h2>
      {changes.map((event, index) => <details key={index}><summary>{event.name || event.text}</summary><div className="coding-agent__diff"><div><h3>변경 전</h3><pre>{event.before ?? '(새 파일)'}</pre></div><div><h3>변경 후</h3><pre>{event.after ?? ''}</pre></div></div></details>)}
    </section>}
  </section>;
}
