import { WrappedPre } from './WordWrap';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ModelInfo, AgentStats } from '../api';
import { captureCloudConfig, CLOUD_SETTINGS_EVENT, CLOUD_PROVIDERS, loadCloudSettings, saveCloudSettings, listCloudModels, type CloudSnapshot } from '../features/cloudAI/cloudAI';
import { capabilityFromModelInfo } from '../modelCapabilities';
import { probeAgentModel, runCodingWorkflow, type AgentEvent, type AgentMode } from '../features/agent/codingAgent';
import { summarizeAgentRun, type AgentConversationTurn } from '../features/agent/conversation';
import { loadAgentHistory, saveAgentHistory, deleteAgentHistory, type AgentHistory } from '../features/agent/agentHistory';
import { activeProjectFile, listProjectFiles, PROJECT_FILES_CHANGED, useProject, type Project } from '../features/chatHistory/projectWorkspace';
import { IMPORT_AGENT_SELECTION, REQUEST_AGENT_SELECTION, parseCodeSelection, replaceCodeSelection, selectionText, type CodeSelection } from '../features/chatHistory/codeSelection';
import { AGENT_FILE_TARGET, REQUEST_AGENT_FILE, openCodeWorkspace } from '../features/chatHistory/codeWorkspace';
import { validateFiles, saveDownload } from '../features/chatHistory/generatedFiles';
import { copyTextToClipboard } from '../clipboard';
import { Icon } from './Icon';
import AgentTerminal, { type TerminalTab } from './AgentTerminal';
import './CodingAgentView.css';

type Props = { isVisible: boolean; currentModel: string | null; serverModels: ModelInfo[]; onBusyChange: (busy: boolean) => void };
type ApprovalMode = 'ask' | 'partial' | 'auto';
const approvalDescriptions: Record<ApprovalMode, string> = {
  auto: '파일 편집과 명령 실행을 모두 자동 승인합니다.',
  partial: '파일 편집은 자동 승인하고, 외부 파일·네트워크에 접근할 수 있는 모든 셸 명령은 실행 전에 승인받습니다.',
  ask: '파일 편집과 명령 실행을 매번 승인받습니다.',
};
type QueuedTask = { contextTokens: number; plan?: { model: string; cloud: CloudSnapshot | null; contextTokens: number }; approvalMode: ApprovalMode; tabId?: string; cloud: CloudSnapshot | null; id: string; task: string; model: string; project: Project | null; targetFile: string; selection?: CodeSelection; mode: AgentMode; allowCommands: boolean; status: 'waiting' | 'running' | 'done' | 'stopped' | 'error' | 'cancelled' };
const taskStatus = { waiting: '대기', running: '실행 중', done: '완료', stopped: '중지', error: '오류', cancelled: '취소' };
const formatExecutionDate = (value: number) => new Date(value).toLocaleString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

type PendingCommand = { kind: 'command' | 'change'; projectPath?: string; command: string; resolve: (approved: boolean) => void };

export default function CodingAgentView({ isVisible, currentModel, serverModels, onBusyChange }: Props) {
  const project = useProject();
  const native = Boolean(window.__TAURI_INTERNALS__);
  const [workPanel, setWorkPanel] = useState(() => {
    try { const saved = JSON.parse(localStorage.getItem('jena_agent_work_panel') || '{}'); return { position: ['left', 'right', 'bottom'].includes(saved.position) ? saved.position as 'left' | 'right' | 'bottom' : 'right' as const, collapsed: saved.collapsed === true }; } catch { return { position: 'right' as 'left' | 'right' | 'bottom', collapsed: false }; }
  });
  useEffect(() => {
    try { localStorage.setItem('jena_agent_work_panel', JSON.stringify(workPanel)); } catch { /* Layout remains usable without storage. */ }
  }, [workPanel]);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalTabs, setTerminalTabs] = useState<TerminalTab[]>([]);
  const [activeTerminal, setActiveTerminal] = useState('');
  const newTerminal = (inProject: boolean) => {
    if (!native || terminalTabs.length >= 8) return;
    const tab = { id: crypto.randomUUID(), projectId: inProject ? project?.id : undefined, label: inProject && project ? project.path : '홈' };
    setTerminalTabs(tabs => [...tabs, tab]); setActiveTerminal(tab.id); setTerminalOpen(true);
  };
  const toggleTerminal = () => {
    if (!native) return;
    if (!terminalTabs.length) newTerminal(Boolean(project));
    else setTerminalOpen(open => !open);
  };
  const closeTerminal = (id: string) => {
    const remaining = terminalTabs.filter(tab => tab.id !== id);
    setTerminalTabs(remaining);
    if (activeTerminal === id) setActiveTerminal(remaining[remaining.length - 1]?.id || '');
    if (!remaining.length) setTerminalOpen(false);
  };
  const [model, setModel] = useState(currentModel || 'Qwen3.5-4B-GGUF');
  const [conversations, setConversations] = useState<Record<string, AgentConversationTurn[]>>({});
  const conversationKey = (tabId: string, path?: string, target = '') => JSON.stringify([tabId, path, target]);
  const [taskTabs, setTaskTabs] = useState([{ id: 'task-1', title: '작업 1', text: '' }]);
  const [activeTaskTab, setActiveTaskTab] = useState('task-1');
  const taskTabNumber = useRef(1);
  const createTaskTab = () => ({ id: crypto.randomUUID(), title: `작업 ${++taskTabNumber.current}`, text: '' });
  const task = taskTabs.find(tab => tab.id === activeTaskTab)?.text || '';
  const setTask: React.Dispatch<React.SetStateAction<string>> = value => setTaskTabs(tabs => tabs.map(tab => tab.id === activeTaskTab ? { ...tab, text: typeof value === 'function' ? value(tab.text) : value } : tab));
  const addTaskTab = () => {
    const tab = createTaskTab();
    setTaskTabs(tabs => [...tabs, tab]);
    setActiveTaskTab(tab.id);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const closeTaskTab = (id: string) => {
    const index = taskTabs.findIndex(tab => tab.id === id);
    if (index < 0) return;
    const remaining = taskTabs.filter(tab => tab.id !== id);
    if (!remaining.length) remaining.push(createTaskTab());
    const nextId = activeTaskTab === id ? remaining[Math.min(index, remaining.length - 1)].id : activeTaskTab;
    setTaskTabs(remaining);
    setActiveTaskTab(nextId);
    requestAnimationFrame(() => document.getElementById(`coding-task-tab-${nextId}`)?.focus());
  };
  const [dock, setDock] = useState<'bottom' | 'left' | 'right'>(() => {
    try { const saved = localStorage.getItem('jena_agent_task_dock'); return saved === 'left' || saved === 'right' ? saved : 'bottom'; } catch { return 'bottom'; }
  });
  const moveDock = (position: 'bottom' | 'left' | 'right') => {
    setDock(position);
    setSettingsOpen(position === 'bottom');
    try { localStorage.setItem('jena_agent_task_dock', position); } catch { /* The selected position remains usable for this session. */ }
  };
  useEffect(() => {
    const frame = requestAnimationFrame(() => document.getElementById(`coding-task-tab-${activeTaskTab}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [activeTaskTab, dock, taskTabs.length]);
  const [settingsOpen, setSettingsOpen] = useState(dock === 'bottom');
  const [scopeCollapsed, setScopeCollapsed] = useState(() => {
    try { return localStorage.getItem('jena_agent_scope_collapsed') === 'true'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('jena_agent_scope_collapsed', String(scopeCollapsed)); } catch { /* Keep the toggle usable without storage. */ }
  }, [scopeCollapsed]);
  const [modelOpen, setModelOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState<QueuedTask[]>([]);
  const [queuePaused, setQueuePaused] = useState(false);
  const submittedRef = useRef<HTMLDivElement>(null);
  const submittedPanelRef = useRef<HTMLElement>(null);
  const [stats, setStats] = useState<AgentStats>();
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [histories, setHistories] = useState<AgentHistory[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [selectedHistory, setSelectedHistory] = useState<AgentHistory>();
  const [historyNotice, setHistoryNotice] = useState('');
  const historyStarted = useRef(false);
  useEffect(() => {
    let active = true;
    void loadAgentHistory().then(records => {
      if (!active) return;
      setHistories(previous => [...previous, ...records.filter(record => !previous.some(item => item.id === record.id))]);
      if (!historyStarted.current && records.length) { setSelectedHistory(records[0]); setHistoryOpen(true); }
    }).catch(error => { if (active) setHistoryNotice(`히스토리 불러오기 실패: ${String(error)}`); });
    return () => { active = false; };
  }, []);
  const persistHistory = (record: AgentHistory) => {
    const snapshot = { ...record, events: record.events.map(({ kind, text, name, before, after, timestamp, streamId, streamState }) => ({ kind, text, name, before, after, timestamp, streamId, streamState })) };
    if (mounted.current) setHistories(previous => [snapshot, ...previous.filter(item => item.id !== snapshot.id)].sort((a, b) => b.created - a.created));
    void saveAgentHistory(snapshot).then(() => {
      if (mounted.current) setHistoryNotice('자동 저장됨 · 이 PC에 보관됩니다.');
    }).catch(error => { if (mounted.current) setHistoryNotice(`히스토리 저장 실패: ${String(error)} · 작업 기록을 내보내 주세요.`); });
  };
  const [probe, setProbe] = useState('아직 검사하지 않았습니다. 실행 전 실제 도구 호출을 검사합니다.');
  const [pending, setPending] = useState<PendingCommand | null>(null);
  const [targetFile, setTargetFile] = useState('');
  const [fileDraft, setFileDraft] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [selection, setSelection] = useState<CodeSelection>();
  const [selectionPreview, setSelectionPreview] = useState('');
  const [mode, setMode] = useState<AgentMode>('edit');
  const [stages, setStages] = useState({ agent: true, plan: false });
  const toggleStage = (stage: 'agent' | 'plan') => {
    const next = { ...stages, [stage]: !stages[stage] };
    setStages(next);
    setMode(next[stage] ? (stage === 'agent' ? 'edit' : 'plan') : next.agent ? 'edit' : 'plan');
  };
  const hasStage = mode === 'review' || stages.agent || stages.plan;
  const executionMode: AgentMode = mode === 'review' ? 'review' : stages.agent ? 'edit' : 'plan';
  const [, refreshCloud] = useState(0);
  useEffect(() => {
    const refresh = () => refreshCloud(value => value + 1);
    window.addEventListener(CLOUD_SETTINGS_EVENT, refresh);
    return () => window.removeEventListener(CLOUD_SETTINGS_EVENT, refresh);
  }, []);
  const role = mode === 'edit' ? 'agent' : 'plan';
  const cloudSettings = loadCloudSettings();
  const [contexts, setContexts] = useState<Partial<Record<'agent' | 'plan', number>>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('jena_agent_context_tokens') || '{}');
      return Object.fromEntries(Object.entries(saved).filter(([key, value]) => ['agent', 'plan'].includes(key) && Number.isInteger(value) && Number(value) >= 8192 && Number(value) <= 4194304));
    } catch { return {}; }
  });
  const roleContext = (target: 'agent' | 'plan', snapshot: CloudSnapshot | null) => contexts[target] ?? snapshot?.profile.contextTokens ?? 8192;
  const captureAgentConfig = (target: 'agent' | 'plan') => {
    const snapshot = captureCloudConfig(target);
    const contextTokens = roleContext(target, snapshot);
    return { contextTokens, cloud: snapshot ? { ...snapshot, profile: { ...snapshot.profile, contextTokens, maxOutputTokens: Math.min(snapshot.profile.maxOutputTokens, Math.floor(contextTokens * 0.4)) } } : null };
  };
  const { cloud, contextTokens } = captureAgentConfig(role);
  const [contextDraft, setContextDraft] = useState(String(contextTokens));
  const [contextError, setContextError] = useState('');
  useEffect(() => { setContextDraft(String(contextTokens)); setContextError(''); }, [role, contextTokens]);
  const saveContext = (value: string) => {
    const tokens = Number(value);
    if (!Number.isInteger(tokens) || tokens < 8192 || tokens > 4194304) {
      setContextError('8,192~4,194,304 사이의 정수를 입력하세요.');
      return;
    }
    const next = { ...contexts, [role]: tokens };
    setContexts(next); setContextError('');
    try { localStorage.setItem('jena_agent_context_tokens', JSON.stringify(next)); }
    catch { setContextError('설정을 저장하지 못했습니다. 이번 세션에만 적용됩니다.'); }
    setProbe('컨텍스트가 변경되었습니다. 다시 검사해 주세요.');
  };
  const provider = cloud?.profile.provider || 'local';
  const [cloudModels, setCloudModels] = useState<string[]>([]);
  const [modelNotice, setModelNotice] = useState('');
  useEffect(() => {
    setCloudModels([]);
    setModelNotice('');
    if (!cloud) return;
    const controller = new AbortController();
    setModelNotice('모델 목록 불러오는 중…');
    void listCloudModels(cloud, controller.signal).then(models => {
      if (!controller.signal.aborted) { setCloudModels(models); setModelNotice(models.length ? '' : '공급자가 반환한 모델이 없습니다. 저장된 모델을 사용합니다.'); }
    }).catch(error => {
      if (!controller.signal.aborted) setModelNotice(`${String(error)} · 저장된 모델은 계속 선택할 수 있습니다.`);
    });
    return () => controller.abort();
  }, [cloud?.profile.id, cloud?.profile.baseUrl, cloud?.apiKey]);
  const selectConnection = (id: string) => {
    const settings = loadCloudSettings();
    saveCloudSettings({ ...settings, roles: { ...settings.roles, [role]: id } });
    setProbe('공급자 또는 모델이 변경되었습니다. 다시 검사해 주세요.');
  };
  const selectModel = (value: string) => {
    if (cloud) {
      const settings = loadCloudSettings();
      saveCloudSettings({ ...settings, profiles: settings.profiles.map(profile => profile.id === cloud.profile.id ? { ...profile, model: value } : profile) });
    } else setModel(value);
    setProbe('모델이 변경되었습니다. 다시 검사해 주세요.');
  };
  const effectiveModel = cloud?.profile.model || model;
  const [allowCommands, setAllowCommands] = useState(true);
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('partial');
  const activeApprovalMode = useRef<ApprovalMode | null>(null);
  const [notice, setNotice] = useState('');
  const [runInfo, setRunInfo] = useState<{ model: string; scope: string; task: string; created: number }>();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const settingsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(event.target as Node)) settingsRef.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const resultsRef = useRef<HTMLDetailsElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const [followStream, setFollowStream] = useState(true);
  const controller = useRef<AbortController | null>(null);
  const approval = useRef<PendingCommand | null>(null);
  const mounted = useRef(true);
  const candidates = useMemo(() => serverModels.filter(item => capabilityFromModelInfo(item) === 'chat' && (item.downloaded === true || item.id === currentModel || item.id === model)), [serverModels, currentModel, model]);
  const choices = [...new Set([model, currentModel || '', ...candidates.map(item => item.id)].filter(Boolean))];
  const shownEvents = selectedHistory?.events || events;
  const executionDate = selectedHistory?.created ?? runInfo?.created;
  const changes = shownEvents.filter(event => event.kind === 'change');
  const latestStream = shownEvents.filter(event => event.kind === 'stream' && (!busy || selectedHistory || !runInfo || (event.timestamp || 0) >= runInfo.created)).at(-1);
  const streamLabels = { receiving: '수신 중 · 아직 저장되지 않음', received: '수신 완료 · 실제 저장·실행은 도구 기록 확인', interrupted: '중단된 응답 · 미완성 도구 실행 안 함', truncated: '응답 잘림 · 미완성 도구 실행 안 함' };
  const streamLabel = (event: AgentEvent) => event.name === '명령 출력' ? ({ receiving: '명령 실행 중 · 출력 수신', received: '명령 출력 종료 · 종료 코드는 작업 기록 확인', interrupted: '명령 중지·오류 · 이미 실행된 효과는 유지', truncated: '명령 출력 일부 생략' }[event.streamState || 'interrupted']) : streamLabels[event.streamState || 'interrupted'];
  useEffect(() => { if (followStream && streamRef.current) streamRef.current.scrollTop = streamRef.current.scrollHeight; }, [latestStream, followStream]);
  const canRun = native && hasStage && Boolean(effectiveModel && (project || selection) && task.trim());
  const waiting = jobs.filter(job => job.status === 'waiting');

  useEffect(() => {
    setTargetFile(''); setFileDraft(''); setSelection(undefined); setNotice('');
    let active = true;
    const refresh = () => {
      if (!project) { setFiles([]); return; }
      void listProjectFiles(project).then(result => {
        if (active) { setFiles(result.files); if (result.truncated) setNotice('파일 목록 일부만 표시합니다. 상대 경로를 직접 입력해 지정할 수도 있습니다.'); }
      }).catch(error => { if (active) setNotice(String(error)); });
    };
    refresh();
    window.addEventListener(PROJECT_FILES_CHANGED, refresh);
    return () => { active = false; window.removeEventListener(PROJECT_FILES_CHANGED, refresh); };
  }, [project?.id]);

  useEffect(() => {
    let active = true;
    setSelectionPreview('');
    if (selection) void selectionText(selection).then(text => { if (active) setSelectionPreview(text); }).catch(error => { if (active) setNotice(String(error)); });
    return () => { active = false; };
  }, [selection]);

  const designate = (name: string) => {
    try {
      const normalized = validateFiles([{ name: name.trim(), content: '' }])[0].name;
      setTargetFile(normalized); setFileDraft(normalized); setSelection(undefined); setNotice('지정 파일만 읽고 수정합니다. 명령 실행은 제외됩니다.');
      if (settingsRef.current) settingsRef.current.open = false;
      inputRef.current?.focus();
    } catch (error) { setNotice(String(error)); }
  };
  useEffect(() => {
    const receive = (event: Event) => {
      if (!isVisible || busy) return;
      const value = parseCodeSelection((event as CustomEvent).detail);
      if (!value) return;
      setSelection(value); setTargetFile(''); setFileDraft(''); setNotice('');
      requestAnimationFrame(() => inputRef.current?.focus());
    };
    const receiveFile = (event: Event) => {
      if (!isVisible || busy) return;
      const value = (event as CustomEvent<{ name: string; projectId: string }>).detail;
      if (value?.projectId === project?.id && typeof value.name === 'string') designate(value.name);
    };
    window.addEventListener(IMPORT_AGENT_SELECTION, receive);
    window.addEventListener(AGENT_FILE_TARGET, receiveFile);
    return () => { window.removeEventListener(IMPORT_AGENT_SELECTION, receive); window.removeEventListener(AGENT_FILE_TARGET, receiveFile); };
  }, [isVisible, busy, project?.id]);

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
    if (mounted.current) {
      setEvents(previous => {
        const index = event.streamId ? previous.findIndex(item => item.streamId === event.streamId) : -1;
        const next = { ...event, timestamp: event.timestamp ?? Date.now() };
        return index < 0 ? [...previous, next] : previous.map((item, i) => i === index ? next : item);
      });
      if (event.selection) setSelection(event.selection);
    }
  };
  const stop = () => {
    setQueuePaused(true);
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
  const changeApprovalMode = (value: ApprovalMode) => {
    setApprovalMode(value);
    if (controller.current) activeApprovalMode.current = value;
    const waiting = approval.current;
    if (waiting && (value === 'auto' || (value === 'partial' && waiting.kind === 'change'))) decide(true);
  };
  const execute = async (job?: QueuedTask) => {
    if (controller.current) return;
    const checkOnly = !job;
    const config = job || { model: effectiveModel, cloud, contextTokens, project, targetFile, selection, mode, allowCommands, approvalMode };
    activeApprovalMode.current = config.approvalMode;
    setApprovalMode(config.approvalMode);
    const submittedTask = job?.task || '';
    const { model: runModel, project: runProject, targetFile: runTarget, selection: runSelection, mode: runMode, allowCommands: runCommands, cloud: runCloud } = config;
    const scope = runSelection ? `${runSelection.name} ${runSelection.startLine}~${runSelection.endLine}줄` : runTarget || runProject?.path || '';
    const contextKey = conversationKey(job?.tabId || activeTaskTab, runProject?.path, runTarget);
    const priorConversation = runSelection ? [] : conversations[contextKey] || [];
    const record: AgentHistory | undefined = job ? { id: job.id, task: submittedTask, model: runModel, scope, mode: runMode, projectPath: runProject?.path, created: Date.now(), updated: Date.now(), status: 'running', events: [] } : undefined;
    let lastStreamSave = 0;
    const recordEvent = (event: AgentEvent) => {
      event = { ...event, timestamp: event.timestamp ?? Date.now() };
      append(event);
      if (record) {
        const index = event.streamId ? record.events.findIndex(item => item.streamId === event.streamId) : -1;
        if (index < 0) record.events.push(event); else record.events[index] = event;
        record.updated = Date.now();
        if (event.kind !== 'stream' || event.streamState !== 'receiving' || Date.now() - lastStreamSave >= 500) { lastStreamSave = Date.now(); persistHistory(record); }
      }
    };
    if (job) setJobs(previous => previous.map(item => item.id === job.id ? { ...item, status: 'running' } : item));
    const active = new AbortController();
    controller.current = active;
    setStats(undefined); setElapsed(0);
    setBusy(true);
    onBusyChange(true);
    if (!checkOnly) {
      historyStarted.current = true;
      setWorkPanel(value => ({ ...value, collapsed: false }));
      setSelectedHistory(undefined);
      recordEvent({ kind: 'status', name: '작업 명령', text: submittedTask });
      setRunInfo({ model: runModel, task: submittedTask, scope, created: record!.created });
      if (resultsRef.current) resultsRef.current.open = true;
    }
    const updateStats = (value: AgentStats) => {
      if (mounted.current && !active.signal.aborted) setStats(value);
      if (record) { record.stats = value; persistHistory(record); }
    };
    const requestApproval = (kind: 'command' | 'change', command: string): Promise<boolean> => {
      if (active.signal.aborted || !mounted.current) return Promise.resolve(false);
      const permission = activeApprovalMode.current ?? config.approvalMode;
      if (permission === 'auto' || (permission === 'partial' && kind === 'change')) {
        recordEvent({ kind: 'status', text: `자동 승인 · ${kind === 'command' ? command : '파일 편집'}` });
        return Promise.resolve(true);
      }
      return new Promise(resolve => {
        const item: PendingCommand = { kind, command, resolve, projectPath: runProject?.path };
        approval.current = item;
        setPending(item);
      });
    };
    try {
      if (checkOnly) {
        setProbe('실제 모델의 구조화된 도구 호출과 결과 처리를 검사하고 있습니다…');
        const detail = await probeAgentModel(runModel, active.signal, updateStats, runCloud, text => setProbe(text), config.contextTokens);
        if (!active.signal.aborted) setProbe(detail);
      } else {
        if (priorConversation.length) recordEvent({ kind: 'status', text: `이전 작업 ${priorConversation.length}개의 맥락을 이어서 실행합니다. 현재 파일은 다시 확인합니다.` });
        await runCodingWorkflow({ conversation: priorConversation, plan: job?.plan, cloud: runCloud, contextTokens: config.contextTokens, model: runModel, project: runProject, task: submittedTask, targetFile: runTarget || undefined, selection: runSelection, mode: runMode, allowCommands: runCommands, signal: active.signal, onEvent: recordEvent, onStats: updateStats,
          approveCommand: command => requestApproval('command', command),
          approveChange: description => requestApproval('change', description),
        });
      }
      if (record) record.status = active.signal.aborted ? 'stopped' : 'done';
      if (job && mounted.current) setJobs(previous => previous.map(item => item.id === job.id ? { ...item, status: active.signal.aborted ? 'stopped' : 'done' } : item));
    } catch (error) {
      if (record) record.status = active.signal.aborted ? 'stopped' : 'error';
      if (mounted.current) {
        setQueuePaused(true);
        if (job) setJobs(previous => previous.map(item => item.id === job.id ? { ...item, status: active.signal.aborted ? 'stopped' : 'error' } : item));
      }
      const text = active.signal.aborted ? '작업을 중지했습니다. 이미 저장한 파일은 유지됩니다.' : String(error);
      if (checkOnly && mounted.current) setProbe(text);
      else {
        recordEvent({ kind: active.signal.aborted ? 'status' : 'error', text });
        if (mounted.current && !active.signal.aborted) {
          setNotice(text);
          if (resultsRef.current) resultsRef.current.open = true;
        }
      }
    } finally {
      if (record) {
        record.updated = Date.now(); persistHistory(record);
        if (!runSelection) setConversations(previous => ({ ...previous, [contextKey]: [...(previous[contextKey] || []), summarizeAgentRun(record)].slice(-6) }));
      }
      approval.current?.resolve(false);
      approval.current = null;
      controller.current = null;
      activeApprovalMode.current = null;
      if (mounted.current) { setBusy(false); setPending(null); }
      onBusyChange(false);
    }
  };
  const start = (checkOnly: boolean, savedTask?: string) => {
    if (checkOnly) { if (native && effectiveModel && !controller.current) void execute(); return; }
    const submittedTask = (savedTask ?? inputRef.current?.value ?? task).trim();
    const blocked = !hasStage ? 'agent 또는 plan을 선택해 주세요.' : !native ? '데스크톱 앱에서 실행해 주세요.' : !effectiveModel ? '작업 모델을 선택해 주세요.' : !(project || selection) ? '왼쪽에서 Agent 작업 폴더를 연결하거나 편집기 선택 영역을 지정해 주세요.' : !submittedTask ? '작업 명령을 입력해 주세요.' : '';
    if (blocked) { setNotice(blocked); return; }
    setNotice('');
    if (!controller.current && waiting.length === 0) setQueuePaused(false);
    const runConfig = captureAgentConfig(executionMode === 'edit' ? 'agent' : 'plan');
    const runCloud = runConfig.cloud;
    const planConfig = captureAgentConfig('plan');
    const plan = executionMode === 'edit' && stages.plan ? { model: planConfig.cloud?.profile.model || model, ...planConfig } : undefined;
    setJobs(previous => [...previous, { id: crypto.randomUUID(), tabId: activeTaskTab, task: submittedTask, model: runCloud?.profile.model || model, contextTokens: runConfig.contextTokens, cloud: runCloud, project, targetFile, selection, mode: executionMode, plan, allowCommands, approvalMode, status: 'waiting' }]);
    if (savedTask === undefined) {
      setTask('');
      if (inputRef.current) { inputRef.current.value = ''; inputRef.current.focus(); }
    }
  };
  useEffect(() => {
    if (!busy && !queuePaused && isVisible && !controller.current) {
      const next = jobs.find(job => job.status === 'waiting');
      if (next) void execute(next);
    }
  }, [jobs, busy, queuePaused, isVisible]);
  useEffect(() => {
    submittedRef.current?.scrollTo({ top: submittedRef.current.scrollHeight, behavior: 'smooth' });
    submittedPanelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [jobs]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (!isVisible) return;
      if (event.ctrlKey && !event.altKey && !event.shiftKey && (event.code === 'Backquote' || event.key === '`')) {
        event.preventDefault(); event.stopImmediatePropagation();
        if (!event.repeat) toggleTerminal();
        return;
      }
      if ((event.target as HTMLElement)?.closest('.agent-terminal')) return;
      if (busy && event.key === 'Escape') { event.preventDefault(); stop(); return; }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey
        || !(event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter')) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (!event.repeat) start(false);
    };
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  });

  const undo = async (event: AgentEvent) => {
    if (!event.undoSelection || busy) return;
    try {
      await replaceCodeSelection(event.undoSelection, '', { action: 'undo' });
      setSelection(event.undoSelection);
      append({ kind: 'status', text: '선택 영역 편집을 되돌렸습니다. 디스크 저장은 Ctrl+S를 사용하세요.' });
    } catch (error) { setNotice(String(error)); }
  };
  const quickTask = (text: string) => { setTask(current => current.trim() ? `${current.trim()}\n${text}` : text); inputRef.current?.focus(); };
  const retryTask = (job: QueuedTask) => {
    if (controller.current || job.status === 'waiting' || job.status === 'running') return;
    if (waiting.length === 0) setQueuePaused(false);
    setJobs(previous => [...previous, { ...job, id: crypto.randomUUID(), status: 'waiting' }]);
  };
  const editTask = (job: Pick<QueuedTask, 'task'>) => {
    setTask(job.task);
    setNotice('요청을 입력창에 가져왔습니다. 내용을 수정한 뒤 현재 작업 모델과 편집 대상으로 실행하세요.');
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };
  const exportLog = () => {
    const info = selectedHistory || runInfo;
    const text = `# 코딩 에이전트 작업 기록\n\n실행 일시: ${executionDate ? formatExecutionDate(executionDate) : '기록 없음'}\n\n모델: ${info?.model || model}\n\n범위: ${info?.scope || ''}\n\n## 작업 지시\n\n${info?.task || task}\n\n${shownEvents.map(event => `## ${event.kind}${event.timestamp ? ` · ${formatExecutionDate(event.timestamp)}` : ''}${event.name ? ` · ${event.name}` : ''}\n\n${event.text}\n${event.kind === 'change' ? `\n변경 전:\n\n${event.before ?? ''}\n\n변경 후:\n\n${event.after ?? ''}\n` : ''}`).join('\n')}`;
    void saveDownload('coding-agent-log.md', new TextEncoder().encode(text)).then(setNotice).catch(error => setNotice(String(error)));
  };

  const modelPicker = (prefix: string) => <>
    <small>현재 모델 설정: {role}</small>
    <label htmlFor={`${prefix}-provider`}>AI 공급자</label>
    <select id={`${prefix}-provider`} value={provider} disabled={busy} onChange={event => selectConnection(event.target.value === 'local' ? 'local' : cloudSettings.profiles.find(profile => profile.provider === event.target.value)!.id)}>
      <option value="local">로컬 · Lemonade</option>
      {CLOUD_PROVIDERS.map(item => <option key={item.id} value={item.id} disabled={!cloudSettings.profiles.some(profile => profile.provider === item.id)}>{item.name}{cloudSettings.profiles.some(profile => profile.provider === item.id) ? '' : ' · 연결 설정 필요'}</option>)}
    </select>
    {cloud && <>
      <label htmlFor={`${prefix}-connection`}>공급자 연결</label>
      <select id={`${prefix}-connection`} value={cloud.profile.id} disabled={busy} onChange={event => selectConnection(event.target.value)}>
        {cloudSettings.profiles.filter(profile => profile.provider === provider).map(profile => <option key={profile.id} value={profile.id}>{profile.name}</option>)}
      </select>
    </>}
    <label htmlFor={prefix}>작업 모델</label>
    <select id={prefix} value={effectiveModel} disabled={busy} onChange={event => selectModel(event.target.value)}>
      {!cloud && <option value="">다운로드한 대화 모델 선택</option>}
      {(cloud ? [...new Set([effectiveModel, ...cloudModels])] : choices).map(name => <option value={name} key={name}>{name}</option>)}
    </select>
    <label htmlFor={`${prefix}-context`}>Context 토큰</label>
    <input id={`${prefix}-context`} type="number" min={8192} max={4194304} step={1} value={contextDraft} disabled={busy}
      aria-describedby={`${prefix}-context-help`} aria-invalid={Boolean(contextError)}
      onChange={event => { setContextDraft(event.target.value); saveContext(event.target.value); }}
      onBlur={() => setContextDraft(String(contextTokens))} />
    <small id={`${prefix}-context-help`}>적용값: {contextTokens.toLocaleString()}토큰 · 입력과 출력을 합한 전체 크기입니다. Agent·Plan별로 저장하며 코드 분석은 Plan 값을 사용합니다. 다음 제출부터 적용됩니다. 로컬 모델은 실행 시 다시 로드할 수 있으며 메모리와 모델 한도에 따라 실패할 수 있습니다.{cloud && ' 클라우드 출력 예산은 전체 크기의 40% 이내로 제한합니다.'}</small>
    {contextError && <small role="alert">{contextError}</small>}
    <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => window.dispatchEvent(new Event('open-cloud-ai-settings'))}>공급자 연결 설정</button>
    <small>Cloud AI setting에서 공급자 연결과 API 키를 설정하세요. Agent와 Plan의 선택은 각각 저장되며 코드 분석은 Plan 설정을 사용합니다.</small>
    {cloud && modelNotice && <small role="status">{modelNotice}</small>}
  </>;

  return <section className="coding-agent" aria-label="코딩 에이전트">
    <nav className="coding-agent__menu" aria-label="Agent 메뉴" onKeyDown={event => { if (event.key === 'Escape' && settingsRef.current) { settingsRef.current.open = false; settingsRef.current.querySelector('summary')?.focus(); } }}>
      <button type="button" className="btn btn--ghost" onClick={() => openCodeWorkspace({ target: 'agent' })}>프로젝트</button>
      <button type="button" className="btn btn--ghost" disabled={!native} aria-expanded={terminalOpen} aria-controls="agent-terminal" title="터미널 표시/숨기기 (Ctrl+`)" onClick={toggleTerminal}>터미널 (Ctrl+`)</button>
      <button type="button" className="btn btn--ghost" disabled={!native || !project || terminalTabs.length >= 8} onClick={() => newTerminal(true)}>프로젝트 폴더 터미널</button>
      <button type="button" className="btn btn--ghost" disabled={!native || terminalTabs.length >= 8} onClick={() => newTerminal(false)}>새 터미널</button>
    <details ref={settingsRef} className="coding-agent__settings"><summary>편집 대상</summary><div className="coding-agent__menu-panel">
      <div className="coding-agent__actions coding-agent__target-actions">
        <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => openCodeWorkspace({ target: 'agent' })}>편집기 열기</button>
        <button type="button" className="btn btn--ghost" disabled={busy || !project} onClick={() => {
          const name = project && activeProjectFile(project);
          if (name) window.dispatchEvent(new Event(REQUEST_AGENT_FILE)); else setNotice('프로젝트 파일을 편집기에서 먼저 열어 주세요.');
        }}>현재 파일 지정</button>
        <button type="button" className="btn btn--ghost" disabled={busy} onMouseDown={event => event.preventDefault()} onClick={() => window.dispatchEvent(new Event(REQUEST_AGENT_SELECTION))}>선택 가져오기 (Ctrl+L)</button>
      </div>
      <div className="coding-agent__target" aria-label="현재 작업 범위">
        <strong>{selection ? `선택 영역 · ${selection.name} · ${selection.startLine}~${selection.endLine}줄` : targetFile ? `지정 파일 · ${targetFile}` : '프로젝트 전체'} · {executionMode === 'edit' ? '구현·수정' : executionMode === 'review' ? '읽기 전용 검토' : '읽기 전용 계획'}</strong>
        {(targetFile || selection) && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => { setTargetFile(''); setFileDraft(''); setSelection(undefined); setNotice('프로젝트 전체 범위로 전환했습니다.'); }}>대상 해제</button>}
        {targetFile && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => openCodeWorkspace({ projectFile: targetFile, target: 'agent' })}>대상 파일 열기</button>}
      </div>
      {selection && <details className="coding-agent__selection"><summary>선택 원문 확인 · {selection.bytes.toLocaleString()} bytes</summary><WrappedPre>{selectionPreview}</WrappedPre></details>}
    <section className="coding-agent__scope" aria-labelledby="coding-agent-scope-title">
      <h2 id="coding-agent-scope-title">편집 대상</h2>
      <div className="coding-agent__file-picker">
        <label htmlFor="coding-agent-file">편집할 파일 경로</label>
        <input id="coding-agent-file" list="coding-agent-file-list" placeholder="예: src/main.py" value={fileDraft} disabled={busy || !project} onChange={event => setFileDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (project && fileDraft.trim()) designate(fileDraft); } }} />
        <datalist id="coding-agent-file-list">{files.map(name => <option value={name} key={name} />)}</datalist>
        <button type="button" className="btn btn--ghost" disabled={busy || !project || !fileDraft.trim()} onClick={() => designate(fileDraft)}>파일 지정</button>
      </div>
      <small>{executionMode !== 'edit' ? '읽기 전용: 파일 수정과 명령 실행 도구를 제공하지 않습니다.' : targetFile || selection ? '지정 범위 밖의 파일 수정과 셸 명령은 허용하지 않습니다.' : '파일을 지정하거나 Ctrl+L로 원문 영역을 가져와 작업 범위를 좁힐 수 있습니다.'}</small>
    </section>
    </div></details>
      <button type="button" className="btn btn--ghost" onClick={() => { setSettingsOpen(true); setModelOpen(true); requestAnimationFrame(() => document.getElementById('coding-agent-model')?.focus()); }}>작업 모델</button>
      <button type="button" className="btn btn--ghost" aria-expanded={historyOpen} aria-controls="coding-agent-history" onClick={() => setHistoryOpen(open => !open)}>히스토리 ({histories.length})</button>
      <button type="button" className="btn btn--ghost" disabled={busy || waiting.length > 0} onClick={() => { historyStarted.current = true; setConversations({}); setSelectedHistory(undefined); setEvents([]); setRunInfo(undefined); setStats(undefined); setElapsed(0); setJobs([]); setTask(''); inputRef.current?.focus(); }}>새 작업</button>
      <button type="button" className="btn btn--ghost" aria-expanded={!workPanel.collapsed} aria-controls="coding-agent-work-panel" onClick={() => setWorkPanel(value => ({ ...value, collapsed: !value.collapsed }))}>작업내용 {workPanel.collapsed ? '펼치기' : '접기'}</button>
      <label className="coding-agent__panel-position">작업내용 위치 <select aria-label="작업내용 위치" value={workPanel.position} onChange={event => setWorkPanel(value => ({ ...value, position: event.target.value as 'left' | 'right' | 'bottom' }))}><option value="left">왼쪽</option><option value="right">오른쪽</option><option value="bottom">아래</option></select></label>
    </nav>
    <section id="agent-terminal" className="agent-terminal" hidden={!terminalOpen} aria-label="Agent 터미널">
      <div className="agent-terminal__toolbar">
        <div role="tablist" aria-label="터미널 목록">{terminalTabs.map((tab, index) => <button key={tab.id} type="button" className="btn btn--ghost" role="tab" aria-selected={activeTerminal === tab.id} onClick={() => setActiveTerminal(tab.id)} title={tab.label}>터미널 {index + 1} · {tab.projectId ? '프로젝트' : '홈'}</button>)}</div>
        <button type="button" className="btn btn--ghost" onClick={() => setTerminalOpen(false)}>터미널 숨기기</button>
      </div>
      {terminalTabs.map(tab => <AgentTerminal key={tab.id} tab={tab} visible={terminalOpen && isVisible && activeTerminal === tab.id} onClose={() => closeTerminal(tab.id)} />)}
    </section>
    <div id="coding-agent-work-panel" className="coding-agent__scroll" data-position={workPanel.position} data-collapsed={workPanel.collapsed} hidden={workPanel.collapsed}>
    <div className="coding-agent__actions coding-agent__panel-heading"><strong>작업내용</strong><button type="button" className="btn btn--ghost" onClick={() => setWorkPanel(value => ({ ...value, collapsed: true }))}>접기</button></div>
    {selectedHistory && <section className="coding-agent__history-selected" aria-label="저장된 작업">
      <strong>{selectedHistory.task}</strong>
      <p>{taskStatus[selectedHistory.status]} · {selectedHistory.model} · {selectedHistory.scope} · {new Date(selectedHistory.created).toLocaleString()}</p>
      {selectedHistory.stats && <p>Context · {selectedHistory.stats.promptTokens ?? '—'} tok · 출력 {selectedHistory.stats.outputTokens ?? '—'} tok</p>}
      <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => { setTask(selectedHistory.task); inputRef.current?.focus(); setNotice('저장된 지시를 가져왔습니다. 현재 모델과 작업 범위를 확인한 뒤 실행하세요.'); }}>지시 가져오기</button>
      <button type="button" className="btn btn--ghost" disabled={busy || waiting.length > 0 || !project || selectedHistory.projectPath !== project.path || Boolean(targetFile || selection)} onClick={() => {
        setConversations(previous => ({ ...previous, [conversationKey(activeTaskTab, project?.path)]: [summarizeAgentRun(selectedHistory)] }));
        setSelectedHistory(undefined); setTask(''); setNotice('이전 작업을 연결했습니다. 추가할 기능이나 수정할 내용을 입력하세요.'); inputRef.current?.focus();
      }}>이 작업 이어가기</button>
      <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => setSelectedHistory(undefined)}>현재 작업 보기</button>
    </section>}
    {!native && <p role="alert" className="coding-agent__notice">로컬 파일 수정과 명령 실행은 Lemonade 데스크톱 앱에서 사용할 수 있습니다.</p>}

      {jobs.length > 0 && <section ref={submittedPanelRef} className="coding-agent__submitted" aria-label="제출한 작업">
        <div className="coding-agent__actions">
          <strong>작업 명령 · 대기 {waiting.length}개{queuePaused && waiting.length > 0 ? ' · 일시정지' : ''}</strong>
          {queuePaused && waiting.length > 0 && <button className="btn btn--ghost" type="button" disabled={busy} onClick={() => setQueuePaused(false)}>대기열 계속 실행</button>}
          {waiting.length > 0 && <button className="btn btn--ghost" type="button" onClick={() => setJobs(previous => previous.map(job => job.status === 'waiting' ? { ...job, status: 'cancelled' } : job))}>대기열 비우기</button>}
        </div>
        <div ref={submittedRef} className="coding-agent__submitted-list">
          {jobs.map(job => <article key={job.id} className={`coding-agent__submitted-task coding-agent__submitted-task--${job.status}`}>
            <div><strong>{taskStatus[job.status]}</strong><small>{job.model} · {job.selection ? `${job.selection.name} 선택 영역` : job.targetFile || job.project?.path} · {job.plan ? 'plan → agent' : job.mode === 'edit' ? 'agent' : job.mode === 'review' ? '검토' : '계획'}</small>
            {job.status === 'waiting' && <button type="button" className="btn btn--ghost" aria-label={`대기 취소: ${job.task}`} onClick={() => setJobs(previous => previous.map(item => item.id === job.id ? { ...item, status: 'cancelled' } : item))}>취소</button>}</div>
            <p>{job.task}</p>
            <div className="coding-agent__actions coding-agent__request-actions" role="group" aria-label="요청 동작">
              <button type="button" className="btn btn--ghost" onClick={() => { void copyTextToClipboard(job.task).then(() => setNotice('요청을 복사했습니다.')).catch(error => setNotice(String(error))); }}>요청복사</button>
              <button type="button" className="btn btn--ghost" disabled={!native || busy || job.status === 'waiting' || job.status === 'running' || job.project?.id !== project?.id} onClick={() => retryTask(job)} title="원래 모델과 작업 범위로 다시 요청합니다">다시요청</button>
              <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => editTask(job)} title="요청을 입력창에 가져와 편집합니다">편집요청</button>
            </div>
          </article>)}
        </div>
      </section>}
    {(busy || latestStream) && <section className="coding-agent__stream" aria-label="Agent 실시간 작업">
      <div className="coding-agent__stream-heading"><strong>실시간 작업</strong><label><input type="checkbox" checked={followStream} onChange={event => setFollowStream(event.target.checked)} /> 자동 스크롤</label></div>
      <p role="status">{latestStream ? streamLabel(latestStream) : '모델 연결·응답 준비 중…'}</p>
      <small>생성 미리보기 · 파일 저장과 명령 실행 결과는 아래 작업 기록에 표시됩니다.</small>
      <div ref={streamRef} className="coding-agent__stream-code" tabIndex={0} aria-label="생성 중인 코드와 도구 호출"><WrappedPre>{latestStream?.text || '첫 응답을 기다리고 있습니다.'}</WrappedPre></div>
    </section>}
    <details ref={resultsRef} className="coding-agent__results" open={selectedHistory ? true : undefined}><summary>작업 결과 · 기록 {shownEvents.length}개 · 변경 {changes.length}개{executionDate && <time className="coding-agent__execution-date" dateTime={new Date(executionDate).toISOString()}>실행 · {formatExecutionDate(executionDate)}</time>}</summary>
    <section className="coding-agent__timeline" aria-labelledby="coding-agent-timeline-title">
      <h2 id="coding-agent-timeline-title">작업 기록</h2>
      <div className="coding-agent__actions">
        <button type="button" className="btn btn--ghost" disabled={busy || !shownEvents.some(event => event.kind === 'message')} onClick={() => { const answer = shownEvents.filter(event => event.kind === 'message').at(-1)?.text || ''; void copyTextToClipboard(answer).then(() => setNotice('마지막 답변을 복사했습니다.')).catch(error => setNotice(String(error))); }}>답변 복사</button>
        <button type="button" className="btn btn--ghost" disabled={busy || !shownEvents.length} onClick={exportLog}>작업 기록 내보내기</button>
        <button type="button" className="btn btn--ghost" disabled={busy || !!selectedHistory || !events.length} title="화면만 비웁니다. 저장된 히스토리는 유지됩니다." onClick={() => setEvents([])}>기록 비우기</button>
      </div>
      {shownEvents.length === 0 && <p className="coding-agent__empty">모델 검사, 파일 탐색, 수정, 실행 결과가 여기에 표시됩니다.</p>}
      <ol aria-live="polite" aria-relevant="additions">
        {shownEvents.map((event, index) => <li key={index} className={`coding-agent__event coding-agent__event--${event.kind}`}><details open={event.kind === 'message' || event.kind === 'error' || event.kind === 'stream'}><summary>{(event.timestamp ?? selectedHistory?.created) && <time className="coding-agent__execution-date" dateTime={new Date(event.timestamp ?? selectedHistory!.created).toISOString()}>{event.timestamp ? '' : '작업 시작 · '}{formatExecutionDate(event.timestamp ?? selectedHistory!.created)}</time>}{event.kind === 'error' ? '오류' : event.kind === 'tool' ? '도구' : event.kind === 'change' ? '파일 변경' : event.kind === 'message' ? '에이전트' : event.kind === 'stream' ? `생성 미리보기 · ${streamLabel(event)}` : '진행'} · {event.name || event.text.split('\n')[0].slice(0, 90)}</summary><WrappedPre>{event.text}</WrappedPre></details></li>)}
      </ol>
    </section>
    {changes.length > 0 && <section className="coding-agent__changes" aria-labelledby="coding-agent-changes-title"><h2 id="coding-agent-changes-title">파일 변경 확인</h2>
      {changes.map((event, index) => <details key={index}><summary>{event.name || event.text}</summary>{event.undoSelection && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void undo(event)}>이 선택 편집 되돌리기</button>}<div className="coding-agent__diff"><div><h3>변경 전</h3><WrappedPre>{event.before ?? '(새 파일)'}</WrappedPre></div><div><h3>변경 후</h3><WrappedPre>{event.after ?? ''}</WrappedPre></div></div></details>)}
    </section>}
    </details>
    </div>
    <div className="coding-agent__composer" data-dock={dock} role="region" aria-label="Agent 작업">
    <section className="coding-agent__scope-card" data-scope={selection ? 'selection' : targetFile ? 'file' : project ? 'folder' : 'empty'} aria-label="실행 범위와 명령 설정">
      <div className="coding-agent__scope-heading"><strong>{selection ? '선택 영역만 수정' : targetFile ? '지정 파일만 수정' : project ? '폴더 전체 작업' : '작업 폴더 미연결'}</strong><span>{executionMode === 'edit' ? '구현·수정' : '읽기 전용'}</span><button type="button" className="btn btn--ghost coding-agent__scope-toggle" aria-expanded={!scopeCollapsed} aria-controls="coding-agent-scope-settings" aria-label={scopeCollapsed ? '실행 범위와 명령 설정 펼치기' : '실행 범위와 명령 설정 접기'} onClick={() => setScopeCollapsed(value => !value)}>{scopeCollapsed ? '▸ 펼치기' : '▾ 접기'}</button></div>
      <label className="coding-agent__permission-mode">권한 승인 방식 <select aria-label="권한 승인 방식" aria-describedby="coding-agent-permission-description" value={approvalMode} onChange={event => changeApprovalMode(event.target.value as ApprovalMode)}>
        <option value="auto">자동 승인</option>
        <option value="partial">중요한 것만 승인</option>
        <option value="ask">승인</option>
      </select></label>
      <p id="coding-agent-permission-description" className="coding-agent__permission-description">{approvalDescriptions[approvalMode]}</p>
      <div id="coding-agent-scope-settings" className="coding-agent__scope-settings" hidden={scopeCollapsed}>
      <div className="coding-agent__scope-path">{selection ? `${selection.name} · ${selection.startLine}~${selection.endLine}줄` : targetFile || project?.path || '왼쪽의 Agent 작업 폴더 열기로 폴더를 연결하세요.'}</div>
      {!targetFile && !selection && <button type="button" className="btn btn--ghost" disabled={busy || !project} onClick={() => { if (settingsRef.current) settingsRef.current.open = true; requestAnimationFrame(() => document.getElementById('coding-agent-file')?.focus()); }}>파일 하나만 지정…</button>}
      {(targetFile || selection) && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => { setTargetFile(''); setFileDraft(''); setSelection(undefined); setNotice('폴더 전체 작업으로 전환했습니다.'); }}>폴더 전체로 전환</button>}

      <label className="coding-agent__command-toggle"><input type="checkbox" checked={allowCommands} disabled={busy || executionMode !== 'edit' || Boolean(targetFile || selection)} onChange={event => setAllowCommands(event.target.checked)} /> 명령 실행 허용 <strong>{executionMode !== 'edit' || targetFile || selection ? '현재 범위에서 사용 불가' : allowCommands ? '켜짐' : '꺼짐'}</strong></label>
      </div>
    </section>
    {notice && <p className="coding-agent__notice-text" role="status">{notice}</p>}
    <form className="coding-agent__command-form" onSubmit={event => { event.preventDefault(); void start(false); }}>
      <div className="coding-agent__task-heading">
        <label className="coding-agent__input-label" htmlFor="coding-agent-task">작업 명령</label>
        <button type="button" className="btn btn--ghost coding-agent__add-task" aria-label="새 작업 명령 추가" title="새 작업 명령 탭 추가" onClick={addTaskTab}>+</button>
      </div>
      <div className="coding-agent__task-tabs" role="tablist" aria-label="작업 명령 탭">
        {taskTabs.map((tab, index) => <div key={tab.id} className="coding-agent__task-tab" role="presentation">
          <button id={`coding-task-tab-${tab.id}`} type="button" role="tab" aria-selected={activeTaskTab === tab.id} aria-controls="coding-agent-command-panel" tabIndex={activeTaskTab === tab.id ? 0 : -1} className="btn btn--ghost" onClick={() => setActiveTaskTab(tab.id)} onKeyDown={event => {
          if (event.key === 'Delete') { event.preventDefault(); closeTaskTab(tab.id); return; }
          const next = event.key === 'ArrowRight' ? (index + 1) % taskTabs.length : event.key === 'ArrowLeft' ? (index + taskTabs.length - 1) % taskTabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? taskTabs.length - 1 : -1;
          if (next < 0) return;
          event.preventDefault(); setActiveTaskTab(taskTabs[next].id);
          requestAnimationFrame(() => document.getElementById(`coding-task-tab-${taskTabs[next].id}`)?.focus());
        }}>{tab.title}{tab.text.trim() ? ' •' : ''}{jobs.some(job => job.tabId === tab.id && job.status === 'running') ? ' · 실행 중' : jobs.some(job => job.tabId === tab.id && job.status === 'waiting') ? ' · 대기' : ''}</button>
          <button type="button" className="btn btn--ghost coding-agent__close-task" aria-label={`${tab.title} 탭 닫기`} title={`${tab.title} 탭 닫기 · 제출한 작업은 계속 유지됩니다`} onClick={() => closeTaskTab(tab.id)}>×</button>
        </div>)}
      </div>
      <div id="coding-agent-command-panel" role="tabpanel" aria-labelledby={`coding-task-tab-${activeTaskTab}`} className={`coding-agent__command${busy ? ' coding-agent__command--busy' : ''}`} aria-busy={busy}>
      <textarea id="coding-agent-task" ref={inputRef} value={task} onChange={event => setTask(event.target.value)} placeholder={busy ? "다음 작업을 입력하고 Ctrl+Enter로 대기열에 추가하세요." : "예: 이 폴더에 할 일 앱을 만들어줘. 이어서 기능 추가나 오류 수정을 요청할 수 있습니다."} rows={3} />
      </div>
      <p role="status" className="coding-agent__notice-text">{selection ? '선택 영역은 현재 원문으로 작업합니다.' : `이 탭·작업 범위의 이전 작업 ${conversations[conversationKey(activeTaskTab, project?.path, targetFile)]?.length || 0}개를 이어갑니다. 새 작업으로 초기화할 수 있습니다.`}</p>
      {busy && <p role="status" className="coding-agent__notice-text" aria-live="polite">{pending ? '사용자 승인 대기 중 · 아래 승인 카드를 확인하세요.' : events.at(-1)?.text.split('\n')[0] || '작업 준비 중…'}</p>}
      <div className="coding-agent__metrics" aria-label="작업 실행 통계">
        <span role="status">{busy ? pending ? '작업 승인 대기' : '작업 진행 중' : stats ? '실행 종료' : '실행 대기'} · {elapsed}초</span>
        <span>Context · {stats?.promptTokens == null ? stats ? '미제공' : busy ? '측정 중' : '—' : `${stats.promptTokens.toLocaleString()} tok`}</span>
        <span>출력 · {stats?.outputTokens == null ? stats ? '미제공' : '—' : `${stats.outputTokens.toLocaleString()} tok`}</span>
        <span>{stats?.speedSource === 'request' ? '요청 평균' : '생성 속도'} · {stats?.tokensPerSecond == null ? stats ? '미제공' : busy ? '측정 중' : '—' : `${stats.tokensPerSecond.toFixed(1)} tok/s`}</span>
        <small>생성 내용은 실시간 표시 · 토큰 통계는 응답 완료 시 갱신 · Context는 최근 요청 입력 수</small>
      </div>
      <div className="coding-agent__actions">
        <button className="btn btn--primary" type="submit" aria-label={busy || (queuePaused && waiting.length > 0) ? "대기열에 추가" : "작업 실행"} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={!canRun}><Icon name="play" size={15} /> {busy || (queuePaused && waiting.length > 0) ? "대기열에 추가" : "작업 실행"} (Ctrl+Enter)</button>
        <button className="btn btn--ghost" type="button" disabled={!busy} onClick={stop}><Icon name="stop" size={15} /> 중지</button>
        <button className="btn btn--ghost" type="button" disabled={!task} onClick={() => { setTask(''); inputRef.current?.focus(); }}>지시 비우기</button>
        <span>{busy ? '작업 진행 중' : selection ? `선택 영역 · ${selection.name}` : project ? `작업 폴더 · ${project.path}` : '프로젝트 폴더 또는 편집기 선택 영역을 지정하세요.'}</span>
      </div>
    <section id="coding-agent-history" className="coding-agent__history" aria-label="Agent 히스토리" hidden={!historyOpen}>
      <h2>Agent 히스토리</h2>
      <input aria-label="히스토리 검색" placeholder="지시, 모델, 작업 범위 검색" value={historyQuery} onChange={event => setHistoryQuery(event.target.value)} />
      <div className="coding-agent__history-list">
      {histories.filter(item => `${item.task} ${item.model} ${item.scope}`.toLowerCase().includes(historyQuery.toLowerCase())).map(item => <article key={item.id}>
        <button type="button" className="btn btn--ghost" disabled={busy || waiting.length > 0} aria-pressed={selectedHistory?.id === item.id} onClick={() => { historyStarted.current = true; setSelectedHistory(item); setWorkPanel(value => ({ ...value, collapsed: false })); if (resultsRef.current) resultsRef.current.open = true; }}>
          <strong>{item.task}</strong>
          <small>{taskStatus[item.status]} · {item.model} · {item.mode === 'edit' ? '구현·수정' : item.mode === 'review' ? '검토' : '계획'} · {new Date(item.created).toLocaleString()}</small>
          <small>{item.scope}</small>
        </button>
        <div className="coding-agent__actions coding-agent__history-actions" role="group" aria-label={`작업 명령 동작: ${item.task}`}>
          <button type="button" className="btn btn--ghost" onClick={() => { void copyTextToClipboard(item.task).then(() => setNotice('작업 명령을 복사했습니다.')).catch(error => setNotice(`복사 실패: ${String(error)}`)); }}>복사</button>
          <button type="button" className="btn btn--ghost" disabled={busy || waiting.length > 0} onClick={() => editTask(item)} title="작업 명령을 입력창으로 가져와 편집합니다">편집</button>
          <button type="button" className="btn btn--ghost" disabled={!native || busy || waiting.length > 0 || !effectiveModel || !(project || selection)} onClick={() => start(false, item.task)} title="현재 모델·작업 범위·작업 모드로 다시 실행합니다">다시요청</button>
        <button type="button" className="btn btn--ghost" disabled={busy || waiting.length > 0} aria-label={`히스토리 삭제: ${item.task}`} onClick={() => {
          if (!window.confirm('이 작업의 저장된 히스토리를 삭제할까요? 변경한 파일은 유지됩니다.')) return;
          void deleteAgentHistory(item.id).then(() => {
            setHistories(previous => previous.filter(record => record.id !== item.id));
            if (selectedHistory?.id === item.id) setSelectedHistory(undefined);
          }).catch(error => setHistoryNotice(`히스토리 삭제 실패: ${String(error)}`));
        }}>삭제</button>
        </div>
      </article>)}
      </div>
      {!histories.length && <p>저장된 작업이 없습니다. Agent, Plan, 코드 분석을 실행하면 여기에 남습니다.</p>}
    </section>
    {historyNotice && <p role="status" className="coding-agent__notice-text">{historyNotice}</p>}
    </form>
    {pending && <section className="coding-agent__approval" aria-labelledby="coding-agent-approval-title" role="alert">
      <h2 id="coding-agent-approval-title">{pending.kind === 'command' ? '명령 실행 승인' : '파일 편집 승인'}</h2>
      <div className="coding-agent__approval-modes" role="group" aria-label="현재 작업 승인 방식">
        {([['auto', '자동 승인'], ['partial', '중요한 것만 승인'], ['ask', '승인']] as const).map(([value, label]) => <button key={value} type="button" className="btn btn--ghost" aria-pressed={approvalMode === value} title={approvalDescriptions[value]} onClick={() => changeApprovalMode(value)}>{label}</button>)}
      </div>
      <p>{approvalDescriptions[approvalMode]} 자동 승인을 선택하면 대기 중인 요청부터 바로 진행합니다.</p>
      <p>시작 폴더: {pending.projectPath}</p>
      <WrappedPre>{pending.command}</WrappedPre>
      <p>{pending.kind === 'command' ? '셸 명령은 현재 사용자 권한으로 실행되며 프로젝트 밖의 파일이나 네트워크에도 접근할 수 있습니다. 내용을 확인한 후 승인하세요.' : '위 파일 내용 또는 선택 영역 변경을 확인한 후 승인하세요.'}</p>
      <div className="coding-agent__actions"><button type="button" className="btn btn--primary" onClick={() => decide(true)}>{pending.kind === 'command' ? '이 명령 실행' : '이 편집 승인'}</button><button type="button" className="btn btn--ghost" onClick={() => decide(false)}>거절</button></div>
    </section>}
    <section className="coding-agent__footer-settings" aria-label="작업 설정">
      <div id="coding-agent-footer-settings" className="coding-agent__footer-settings-body" hidden={!settingsOpen}>
      <div className="coding-agent__dock" role="group" aria-label="작업창 위치">
        <span>작업창 위치</span>
        {([['bottom', '하단'], ['left', '왼쪽'], ['right', '오른쪽']] as const).map(([value, label]) => <button key={value} type="button" className="btn btn--ghost" aria-pressed={dock === value} onClick={() => moveDock(value)}>{label}</button>)}
      </div>
      <div className="coding-agent__modes" role="group" aria-label="작업 모드">
        {(['agent', 'plan'] as const).map(stage => <label key={stage} className="btn btn--ghost coding-agent__stage"><input type="checkbox" checked={mode !== 'review' && stages[stage]} disabled={busy} onChange={() => toggleStage(stage)} />{stage}</label>)}
        <button type="button" className="btn btn--ghost" aria-pressed={mode === 'review'} disabled={busy} onClick={() => { setStages({ agent: false, plan: false }); setMode('review'); }}>코드 분석</button>
      </div>
      <div className="coding-agent__composer-tools">
        <button type="button" className="btn btn--ghost" aria-expanded={modelOpen} aria-controls="coding-agent-model-panel" title={`작업 모델: ${effectiveModel || '모델 선택'}`} onClick={() => setModelOpen(open => !open)}><span aria-hidden="true">{modelOpen ? '▾' : '▸'}</span> 작업 모델</button>
        <button type="button" className="btn btn--ghost" aria-expanded={taskOpen} aria-controls="coding-agent-task-panel" onClick={() => setTaskOpen(open => !open)}><span aria-hidden="true">{taskOpen ? '▾' : '▸'}</span> 작업 지시</button>
      </div>
      <small className="coding-agent__stage-summary">{mode === 'review' ? '코드 분석 · 읽기 전용' : stages.agent && stages.plan ? 'plan → agent 순서로 실행합니다.' : stages.agent ? 'agent만 실행합니다.' : stages.plan ? 'plan만 실행합니다. 파일은 수정하지 않습니다.' : 'agent 또는 plan을 선택해 주세요.'}</small>
      <div id="coding-agent-model-panel" className="coding-agent__model-fold" hidden={!modelOpen}>
      <p className="coding-agent__connection" role="status">{cloud ? `Cloud AI · ${cloud.profile.name} · ${effectiveModel} · 컨텍스트 ${cloud.profile.contextTokens.toLocaleString()} tok · 출력 ${cloud.profile.maxOutputTokens.toLocaleString()} tok` : `로컬 모델 · ${model || '선택 필요'}`} · {mode === 'edit' ? '프로젝트 구현·수정' : '읽기 전용 · 파일 분석과 계획'}</p>
      <div className="coding-agent__model coding-agent__model--composer">
      {modelPicker('coding-agent-model')}
      <button className="btn btn--ghost" type="button" disabled={!native || busy || !effectiveModel} onClick={() => void start(true)}>모델 도구 호출 검사</button>
      <p role="status">{probe}</p>
      <small>도구 호출 검사는 실행 호환성을 확인합니다. 코드 품질과 복잡한 작업 수행 능력까지 보장하지는 않습니다.</small>
      </div>
      </div>
      <div id="coding-agent-task-panel" className="coding-agent__task-fold" hidden={!taskOpen}>
      <div className="coding-agent__quick" aria-label="빠른 작업 지시">
        {[['오류 수정', '오류 원인을 찾고 관련 코드를 수정해줘.'], ['리팩터링', '기존 동작을 유지하면서 코드를 읽기 쉽게 리팩터링해줘.'], ['테스트 추가', '현재 동작을 확인하는 테스트를 추가해줘.'], ['주석·문서', '이 코드의 사용법과 필요한 설명을 정리해줘.']].map(([label, text]) => <button key={label} type="button" className="btn btn--ghost" onClick={() => quickTask(text)}>{label}</button>)}
      </div>
      </div>
      </div>
      <button type="button" className="btn btn--ghost coding-agent__settings-toggle" aria-expanded={settingsOpen} aria-controls="coding-agent-footer-settings" onClick={() => setSettingsOpen(open => !open)}><span aria-hidden="true">{settingsOpen ? '▾' : '▸'}</span> 작업 설정</button>
    </section>
    </div>
  </section>;
}
