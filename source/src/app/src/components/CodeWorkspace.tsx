import { WrapButton, useWordWrap } from './WordWrap';
import { editorOffsetTop } from '../features/chatHistory/editorViewport';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import hljs from 'highlight.js';
import { copyTextToClipboard } from '../clipboard';
import FilePathMenu, { projectLocation, type FilePathTarget } from './FilePathMenu';
import ProjectFileTree from './ProjectFileTree';
import EditorSearch from './EditorSearch';
import { changedLines, createHistory, recordEdit, moveHistory, readHistory, writeHistory, listHistories, type EditorHistory } from '../features/chatHistory/editorHistory';
import { mirrorInput, selectOccurrences, type MultiSelection } from '../features/chatHistory/multiSelection';
import { editLines, type EditorEdit } from '../features/chatHistory/editorCommands';
import MarkdownMessage from './MarkdownMessage';
import { compressSelection, DOCUMENT_EDIT, IMPORT_CODE_SELECTION, IMPORT_AGENT_SELECTION, REQUEST_AGENT_SELECTION, REPLACE_CODE_SELECTION, type CodeSelection, type CodeReplacement, type DocumentEdit } from '../features/chatHistory/codeSelection';
import { validateFiles, saveGeneratedFile, type GeneratedFile } from '../features/chatHistory/generatedFiles';
import { fileLanguage, htmlPreview, OPEN_CODE_WORKSPACE, CHAT_DOCUMENT_CREATED, PROJECT_FILE_DISCUSSION, AGENT_FILE_TARGET, REQUEST_AGENT_FILE, type OpenCodeRequest } from '../features/chatHistory/codeWorkspace';
import { createProjectDirectory, disconnectProject, openProjectFolder, PROJECT_FILES_CHANGED, readProjectFile, restoreRememberedProject, saveFilesToProject, selectProject, setActiveProjectFile, setProject, useProject, writeProjectFiles, type Project } from '../features/chatHistory/projectWorkspace';
import '../styles/hljs-styles.css';
import './CodeWorkspace.css';

interface FileTab extends GeneratedFile { id: number; group?: number; original: string | null; project?: Project; source: 'project' | 'generated' | 'local' }
interface SelectionTarget { tabId: number; content: string; start: number; end: number; undoRoot?: string }
interface Tree { files: string[]; folders: Map<string, Tree> }
let nextTab = 0;
let nextGroup = 0;
const dirty = (tab: FileTab) => tab.original === null || tab.content !== tab.original;
function sourceOffset(content: string, offset: number): number {
  let source = 0;
  for (let visible = 0; source < content.length && visible < offset; visible++) source += content[source] === '\r' && content[source + 1] === '\n' ? 2 : 1;
  return source;
}

function FileTree({ paths, directories, onOpen, disabled, active }: { paths: string[]; directories: string[]; onOpen: (name: string) => void; disabled: boolean; active?: string }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const root = useMemo(() => {
    const root: Tree = { files: [], folders: new Map() };
    for (const path of [...directories.map(path => path + '/'), ...paths]) {
      const parts = path.split('/');
      let node = root;
      for (const part of parts.slice(0, -1)) { if (!node.folders.has(part)) node.folders.set(part, { files: [], folders: new Map() }); node = node.folders.get(part)!; }
      if (!path.endsWith('/')) node.files.push(path);
    }
    return root;
  }, [paths, directories]);
  const render = (node: Tree, parent = ''): React.ReactNode => <>
    {Array.from(node.folders).map(([folder, child]) => { const path = parent + folder; return <details key={folder} open={expanded.has(path)} className="code-workspace__folder" onToggle={event => {
      if (event.target !== event.currentTarget) return;
      const open = event.currentTarget.open;
      setExpanded(current => { if (current.has(path) === open) return current; const next = new Set(current); if (open) next.add(path); else next.delete(path); return next; });
    }}><summary data-copy-path={path} data-relative-path="true" title={path}>{folder}</summary><div>{render(child, path + '/')}</div></details>; })}
    {node.files.map(name => <button key={name} type="button" className={`code-workspace__file${name === active ? ' is-active' : ''}`} data-copy-path={name} data-relative-path="true" aria-current={name === active ? 'true' : undefined} title={name} disabled={disabled} onClick={() => onOpen(name)}><span aria-hidden="true">{name.split('.').pop()?.toUpperCase()}</span>{name.split('/').pop()}</button>)}
  </>;
  return <><button type="button" className="btn btn--ghost" onClick={() => setExpanded(new Set())}>모든 폴더 접기</button><nav aria-label="프로젝트 탐색기">{render(root)}</nav></>;
}

export default function CodeWorkspace({ disabled, visible = true, assistantTarget = 'chat' }: { disabled: boolean; visible?: boolean; assistantTarget?: 'chat' | 'agent' }) {
  const project = useProject(assistantTarget);
  const scopeLabel = assistantTarget === 'chat' ? 'Chat 파일' : 'Agent 작업';
  const [pathTarget, setPathTarget] = useState<FilePathTarget | null>(null);
  const closePathMenu = React.useCallback(() => setPathTarget(null), []);
  const [open, setOpen] = useState(false);
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const histories = useRef(new Map<number, EditorHistory>());
  const loadingHistory = useRef(new Set<number>());
  const [historyVersion, setHistoryVersion] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [backups, setBackups] = useState<EditorHistory[] | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [activeId, setActiveId] = useState<number | null>(null);
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [editorOpen, setEditorOpen] = useState(true);
  const [folderName, setFolderName] = useState('');
  const [width, setWidth] = useState(60);
  const [resizing, setResizing] = useState(false);
  const resizeStart = useRef<{ x: number; width: number; containerWidth: number } | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const choosingAgentFolder = useRef(false);
  const [mode, setMode] = useState<'code' | 'edit' | 'preview'>('code');
  const [documentZoom, setDocumentZoom] = useState(100);
  const [wrap] = useWordWrap();
  const measureRef = useRef<HTMLDivElement>(null);
  const [lineMetrics, setLineMetrics] = useState<{ top: number; height: number }[]>([]);
  const [multiSelection, setMultiSelection] = useState<(MultiSelection & { tabId: number }) | null>(null);
  const composing = useRef(false);
  const multiRef = useRef(multiSelection);
  multiRef.current = multiSelection;
  const clearMultiSelection = () => { multiRef.current = null; setMultiSelection(null); };
  const [search, setSearch] = useState<{ replace: boolean; seed: string; request: number } | null>(null);
  const [newName, setNewName] = useState('');
  const [preview, setPreview] = useState('');
  const [previewWarnings, setPreviewWarnings] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const explorerRef = useRef<HTMLElement>(null);
  const editorMainRef = useRef<HTMLDivElement>(null);
  const numbersRef = useRef<HTMLPreElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const pendingSelection = useRef<(EditorEdit & { tabId: number; direction: 'forward' | 'backward' | 'none' }) | null>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const sourceRef = useRef<HTMLElement>(null);
  const selectionTargets = useRef(new Map<string, SelectionTarget>());
  const selectionUndo = useRef(new Map<string, { target: SelectionTarget; after: string; nextId: string }>());
  const positions = useRef(new Map<number, { content: string; start: number; end: number }>());
  const streams = useRef(new Map<string, { tabId: number; expected: string; prefix: string; suffix: string }>());
  const [streamingTab, setStreamingTab] = useState<number | null>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const tab = tabs.find(file => file.id === activeId);
  const navigationLocked = busy || streamingTab !== null;
  const locked = disabled || busy || streamingTab !== null || Boolean(tab && !histories.current.has(tab.id));
  const native = Boolean(window.__TAURI_INTERNALS__);
  const isHtml = Boolean(tab && /\.html?$/i.test(tab.name));
  const isMarkdown = Boolean(tab && /\.(md|markdown)$/i.test(tab.name));
  const canWriteProject = Boolean(tab?.project && tab.project.id === project?.id);
  const history = tab ? histories.current.get(tab.id) : undefined;
  const persistHistory = (id: number, next: EditorHistory) => {
    histories.current.set(id, next);
    setHistoryVersion(version => version + 1);
    void writeHistory(next).catch(error => setHistoryError(`편집 이력 저장 실패: ${String(error)}. 파일을 별도로 저장하세요.`));
  };
  useEffect(() => {
    for (const file of tabs) {
      const saved = histories.current.get(file.id);
      if (saved) {
        if (saved.content !== file.content && !(composing.current && multiRef.current?.tabId === file.id)) persistHistory(file.id, recordEdit(saved, file.content));
      } else if (!loadingHistory.current.has(file.id)) {
        loadingHistory.current.add(file.id);
        // Project paths survive reconnects. Imported files get isolated identities to avoid same-name collisions.
        const key = file.project ? `${assistantTarget === 'chat' ? 'chat:' : ''}project:${file.project.path.toLowerCase()}:${file.name.toLowerCase()}` : `${assistantTarget}:document:${crypto.randomUUID()}`;
        void readHistory(key).then(previous => {
          const current = tabsRef.current.find(tab => tab.id === file.id);
          if (!current) return;
          const initial = previous || createHistory(key, file.name, file.original ?? '');
          persistHistory(file.id, recordEdit(initial, current.content));
        }).catch(error => {
          const current = tabsRef.current.find(tab => tab.id === file.id);
          if (current) histories.current.set(file.id, recordEdit(createHistory(key, file.name, file.original ?? ''), current.content));
          setHistoryError(`IndexedDB에 접근하지 못했습니다: ${String(error)}. 현재 Undo 기록은 이 창에서만 유지됩니다.`);
          setHistoryVersion(version => version + 1);
        });
      }
    }
  }, [tabs]);
  const restoreRevision = (next: EditorHistory, message: string) => {
    if (!tab || locked) return;
    clearMultiSelection();
    const before = tab.content.replace(/\r\n/g, '\n');
    const content = next.content.replace(/\r\n/g, '\n');
    let end = before.length, nextEnd = content.length;
    while (end > 0 && nextEnd > 0 && before[end - 1] === content[nextEnd - 1]) { end--; nextEnd--; }
    pendingSelection.current = { tabId: tab.id, content, start: nextEnd, end: nextEnd, direction: 'none' };
    positions.current.set(tab.id, { content: next.content, start: sourceOffset(next.content, nextEnd), end: sourceOffset(next.content, nextEnd) });
    persistHistory(tab.id, next);
    setTabs(current => current.map(file => file.id === tab.id ? { ...file, content: next.content } : file));
    setStatus(`${message} 확인 후 파일 저장(Ctrl+S)을 누르세요.`);
  };
  const undo = (redo = false) => {
    if (!tab || locked) return;
    const current = histories.current.get(tab.id);
    if (!current) return;
    // Include the latest render even if its recording effect has not run yet.
    const latest = recordEdit(current, tab.content);
    const next = moveHistory(latest, latest.cursor + (redo ? 1 : -1));
    if (next.cursor === latest.cursor) return;
    restoreRevision(next, redo ? '다시 실행했습니다.' : '실행을 취소했습니다.');
  };

  const openSearch = (replace: boolean) => {
    if (!tab) return;
    clearMultiSelection();
    rememberPosition();
    const saved = positions.current.get(tab.id);
    const seed = saved?.content === tab.content ? tab.content.slice(saved.start, saved.end).replace(/\r\n/g, '\n') : '';
    setEditorOpen(true); setMode('edit');
    setSearch(current => ({ replace, seed, request: (current?.request ?? 0) + 1 }));
  };
  const selectAllOccurrences = () => {
    if (!tab || locked) return;
    rememberPosition();
    const editor = editorRef.current;
    const saved = positions.current.get(tab.id);
    const content = tab.content.replace(/\r\n/g, '\n');
    const start = mode === 'edit' && editor ? editor.selectionStart : tab.content.slice(0, saved?.start ?? 0).replace(/\r\n/g, '\n').length;
    const end = mode === 'edit' && editor ? editor.selectionEnd : tab.content.slice(0, saved?.end ?? 0).replace(/\r\n/g, '\n').length;
    const selection = selectOccurrences(content, start, end);
    if (!selection) { setStatus('선택할 단어나 문자열에 커서를 놓아 주세요.'); return; }
    setEditorOpen(true); setMode('edit'); setSearch(null);
    const next = { ...selection, tabId: tab.id };
    multiRef.current = next; setMultiSelection(next);
    const primary = selection.ranges[selection.primary];
    pendingSelection.current = { ...primary, content, tabId: tab.id, direction: 'none' };
    setStatus(`${selection.ranges.length}곳을 선택했습니다. 입력하면 함께 수정됩니다. Esc로 다중 선택을 해제합니다.`);
  };
  useEffect(() => {
    if (multiRef.current && (multiRef.current.tabId !== tab?.id || !open || !visible || !editorOpen)) clearMultiSelection();
  }, [tab?.id, open, visible, editorOpen]);
  useEffect(() => { if (mode !== 'edit') clearMultiSelection(); }, [mode]);
  useEffect(() => {
    if (!composing.current && multiRef.current && (locked || multiRef.current.content !== tab?.content.replace(/\r\n/g, '\n'))) clearMultiSelection();
  }, [tab?.content, locked]);
  const handleEditorInput = (value: string, start: number, end: number) => {
    if (!tab) return;
    if (composing.current) {
      const content = tab.content.includes('\r\n') ? value.replace(/\n/g, '\r\n') : value;
      setTabs(current => current.map(file => file.id === tab.id ? { ...file, content } : file));
      return;
    }
    const session = multiRef.current;
    const mirrored = session && session.tabId === tab.id ? mirrorInput(session, value) : null;
    const nextValue = mirrored?.content ?? value;
    if (mirrored) {
      const next = { ...mirrored, tabId: tab.id };
      multiRef.current = next; setMultiSelection(next);
      pendingSelection.current = { ...mirrored.ranges[mirrored.primary], content: nextValue, tabId: tab.id, direction: 'none' };
    } else clearMultiSelection();
    const content = tab.content.includes('\r\n') ? nextValue.replace(/\n/g, '\r\n') : nextValue;
    positions.current.set(tab.id, { content, start: sourceOffset(content, start), end: sourceOffset(content, end) });
    setTabs(current => current.map(file => file.id === tab.id ? { ...file, content } : file));
  };
  const applyEditorEdit = (edit: EditorEdit) => {
    clearMultiSelection();
    const editor = editorRef.current;
    if (!tab || !editor || locked) return;
    const direction = editor.selectionDirection;
    const before = editor.value;
    if (before === edit.content) { editor.focus(); editor.setSelectionRange(edit.start, edit.end, direction); return; }
    pendingSelection.current = { ...edit, tabId: tab.id, direction };
    let start = 0;
    while (start < before.length && start < edit.content.length && before[start] === edit.content[start]) start++;
    let end = before.length; let nextEnd = edit.content.length;
    while (end > start && nextEnd > start && before[end - 1] === edit.content[nextEnd - 1]) { end--; nextEnd--; }
    editor.focus(); editor.setSelectionRange(start, end);
    // Native insertion keeps keyboard edits in the WebView's undo history.
    document.execCommand('insertText', false, edit.content.slice(start, nextEnd));
    const content = tab.content.includes('\r\n') ? edit.content.replace(/\n/g, '\r\n') : edit.content;
    positions.current.set(tab.id, { content, start: sourceOffset(content, edit.start), end: sourceOffset(content, edit.end) });
    setTabs(current => current.map(file => file.id === tab.id ? { ...file, content } : file));
  };
  useLayoutEffect(() => {
    const edit = pendingSelection.current;
    const editor = editorRef.current;
    if (!edit || !editor || edit.tabId !== tab?.id || editor.value !== edit.content) return;
    pendingSelection.current = null;
    editor.setSelectionRange(edit.start, edit.end, edit.direction);
    const lineHeight = parseFloat(getComputedStyle(editor).lineHeight) || 20;
    const top = editorOffsetTop(editor, edit.start);
    if (top < editor.scrollTop || top + lineHeight > editor.scrollTop + editor.clientHeight) editor.scrollTop = Math.max(0, top - editor.clientHeight / 2);
    syncEditorScroll();
    if (multiRef.current) editor.focus({ preventScroll: true });
  }, [tab?.content, tab?.id, mode, multiSelection]);

  const rememberPosition = () => {
    if (!tab || mode === 'preview') return;
    if (mode === 'edit' && editorRef.current) {
      positions.current.set(tab.id, { content: tab.content, start: sourceOffset(tab.content, editorRef.current.selectionStart), end: sourceOffset(tab.content, editorRef.current.selectionEnd) });
    } else if (mode === 'code') {
      const selection = window.getSelection();
      const code = sourceRef.current;
      if (!selection?.rangeCount || !code) return;
      const range = selection.getRangeAt(0);
      if (!code.contains(range.startContainer) || !code.contains(range.endContainer)) return;
      const prefix = range.cloneRange(); prefix.selectNodeContents(code); prefix.setEnd(range.startContainer, range.startOffset);
      positions.current.set(tab.id, { content: tab.content, start: sourceOffset(tab.content, prefix.toString().length), end: sourceOffset(tab.content, prefix.toString().length + range.toString().length) });
    }
  };
  useEffect(() => {
    const remember = () => { if (mode === 'code') rememberPosition(); };
    document.addEventListener('selectionchange', remember);
    return () => document.removeEventListener('selectionchange', remember);
  }, [tab, mode]);

  useEffect(() => {
    const edit = (event: Event) => {
      const request = (event as CustomEvent<DocumentEdit>).detail;
      if (assistantTarget !== 'chat') return;
      try {
        if (request.action === 'end') {
          streams.current.delete(request.id!);
          if (!streams.current.size) setStreamingTab(null);
          request.complete(); return;
        }
        if (request.action === 'update') {
          const stream = streams.current.get(request.id!);
          const file = stream && tabsRef.current.find(file => file.id === stream.tabId);
          if (!stream || !file) throw new Error('실시간 입력 대상이 닫혔습니다.');
          if (file.content !== stream.expected) throw new Error('문서가 변경되어 실시간 입력을 중지했습니다.');
          const text = file.content.includes('\r\n') ? (request.content || '').replace(/\r?\n/g, '\r\n') : (request.content || '');
          const content = stream.prefix + text + stream.suffix;
          validateFiles([{ name: file.name, content }]);
          stream.expected = content;
          tabsRef.current = tabsRef.current.map(current => current.id === file.id ? { ...current, content } : current);
          positions.current.set(file.id, { content, start: stream.prefix.length + text.length, end: stream.prefix.length + text.length });
          setTabs(tabsRef.current);
          request.complete(); return;
        }
        if (!open || !visible || !tab) throw new Error('코드 작업실에서 대상 파일을 먼저 열어 주세요.');
        if (busy || (disabled && request.action !== 'begin')) throw new Error('진행 중인 작업이 끝난 후 다시 시도해 주세요.');
        if (streams.current.size) throw new Error('실시간 입력이 끝난 후 다시 시도해 주세요.');
        const saved = positions.current.get(tab.id);
        if (saved && saved.content !== tab.content && request.mode !== 'append') throw new Error('문서가 변경되었습니다. 커서나 선택 영역을 다시 지정해 주세요.');
        const cursor = saved?.start ?? 0;
        const lineEnd = tab.content.indexOf('\n', cursor);
        const start = request.mode === 'append' ? tab.content.length : request.mode === 'line-below' ? (lineEnd < 0 ? tab.content.length : lineEnd + 1) : cursor;
        const end = request.mode === 'replace' ? saved?.end ?? start : start;
        if (request.mode === 'replace' && start === end) throw new Error('문서에서 대체할 영역을 먼저 선택해 주세요.');
        if (request.action === 'begin') {
          streams.current.set(request.id!, { tabId: tab.id, expected: tab.content, prefix: tab.content.slice(0, start), suffix: tab.content.slice(end) });
          setStreamingTab(tab.id); setEditorOpen(true); setMode('edit');
          setStatus('AI 답변을 문서에 실시간 입력합니다. 종료 후 Ctrl+S로 저장하세요.');
          request.complete(); return;
        }
        const newline = tab.content.includes('\r\n') ? '\r\n' : '\n';
        const answer = (request.content || '').replace(/\r?\n/g, newline);
        const text = request.mode === 'line-below'
          ? (lineEnd < 0 && start > 0 ? newline : '') + answer + (start < tab.content.length && answer && !answer.endsWith('\n') ? newline : '')
          : answer;
        const content = tab.content.slice(0, start) + text + tab.content.slice(end);
        validateFiles([{ name: tab.name, content }]);
        tabsRef.current = tabsRef.current.map(file => file.id === tab.id ? { ...file, content } : file);
        positions.current.set(tab.id, { content, start: start + text.length, end: start + text.length });
        setTabs(tabsRef.current); setEditorOpen(true); setMode('edit');
        setStatus('문서에 답변을 넣었습니다. 확인 후 Ctrl+S로 저장하세요.');
        requestAnimationFrame(() => { const editor = editorRef.current; if (editor) { const offset = content.slice(0, start + text.length).replace(/\r\n/g, '\n').length; editor.setSelectionRange(offset, offset); } });
        request.complete();
      } catch (error) { request.complete(String(error)); }
    };
    window.addEventListener(DOCUMENT_EDIT, edit);
    return () => window.removeEventListener(DOCUMENT_EDIT, edit);
  }, [open, visible, tab, busy, disabled]);

  useEffect(() => {
    void restoreRememberedProject(assistantTarget).then(restored => { if (restored) setOpen(true); }).catch(error => { setStatus(String(error)); });
  }, []);
  useEffect(() => { if (tab?.project && canWriteProject) setActiveProjectFile(tab.project.id, tab.name, assistantTarget); else setActiveProjectFile(null, '', assistantTarget); }, [tab?.id, project]);

  const copyContent = async (selectionOnly = false) => {
    if (!tab) return;
    rememberPosition();
    const saved = positions.current.get(tab.id);
    const content = selectionOnly
      ? saved?.content === tab.content ? tab.content.slice(saved.start, saved.end) : ''
      : tab.content;
    if (!content) { setStatus(selectionOnly ? '복사할 내용을 먼저 선택해 주세요.' : '빈 파일입니다. 복사할 내용이 없습니다.'); return; }
    try {
      await copyTextToClipboard(content);
      setStatus(selectionOnly ? '선택한 내용을 복사했습니다.' : '파일 전체 내용을 복사했습니다.');
    } catch (error) { setStatus(`내용 복사 실패: ${String(error)}`); }
  };
  const copyExplorer = async () => {
    const entries = Array.from(explorerRef.current?.querySelectorAll<HTMLElement>('nav [data-copy-path]') || []).filter(element => {
      for (let parent = element.parentElement; parent && parent !== explorerRef.current; parent = parent.parentElement) {
        if (parent instanceof HTMLDetailsElement && !parent.open && !parent.querySelector(':scope > summary')?.contains(element)) return false;
      }
      return true;
    });
    const content = entries.map(element => element.dataset.copyPath).join('\n');
    if (!content) { setStatus('복사할 Explorer 목록이 없습니다.'); return; }
    try {
      await copyTextToClipboard(content);
      setStatus(`Explorer에 표시된 ${entries.length}개 파일·폴더 경로를 복사했습니다.`);
    } catch (error) { setStatus(`Explorer 목록 복사 실패: ${String(error)}`); }
  };
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setStatus('');
    try { await action(); } catch (error) { setStatus(String(error)); } finally { setBusy(false); }
  };
  const chooseAgentFolder = async () => {
    if (choosingAgentFolder.current) return;
    choosingAgentFolder.current = true;
    setStatus('Agent 작업 폴더를 선택하세요.');
    try {
      const chosen = await selectProject('agent');
      if (chosen) {
        setProject(chosen, 'agent');
        setStatus('Agent 작업 폴더를 연결했습니다. 이미 제출한 작업은 기존 폴더에서 계속하고, 새 요청부터 선택한 폴더를 사용합니다.');
      } else setStatus('폴더 선택을 취소했습니다.');
    } catch (error) { setStatus(String(error)); }
    finally { choosingAgentFolder.current = false; }
  };
  const addTab = (file: GeneratedFile, source: FileTab['source'], fileProject?: Project, isNew = false, group?: number) => {
    const existing = tabsRef.current.find(tab => tab.name === file.name && tab.source === source && tab.project?.id === fileProject?.id && (source === 'project' || (tab.group === group && tab.original === file.content)));
    if (existing) { setActiveId(existing.id); setEditorOpen(true); return; }
    if (tabsRef.current.length >= 100) throw new Error('열린 파일은 최대 100개입니다. 사용하지 않는 탭을 닫아 주세요.');
    const created = { ...file, source, group, project: fileProject, original: isNew ? null : file.content, id: ++nextTab };
    tabsRef.current = [...tabsRef.current, created];
    setTabs(tabsRef.current); setActiveId(created.id); setEditorOpen(true);
  };
  const readProject = async (name: string, selected: Project) => {
    const content = await readProjectFile(selected, name);
    setTabs(current => current.map(file => file.project?.id === selected.id && file.name === name && !dirty(file) ? { ...file, content, original: content } : file));
    addTab({ name, content }, 'project', selected);
    setMode(disabled ? 'code' : 'edit');
  };
  const save = async () => {
    if (!tab) return;
    const snapshot = histories.current.get(tab.id);
    if (!snapshot) throw new Error('원본 보관이 끝난 후 저장해 주세요.');
    await writeHistory(recordEdit(snapshot, tab.content));
    if (canWriteProject && tab.project) {
      await writeProjectFiles(tab.project, [{ name: tab.name, content: tab.content, expectedContent: tab.original }]);
      setStatus(`${tab.name} 저장 완료`);
      setTabs(current => current.map(file => file.id === tab.id ? { ...file, original: tab.content } : file));
    } else {
      const result = await saveGeneratedFile(tab);
      setStatus(result);
      if (result === '파일을 저장했습니다.') setTabs(current => current.map(file => file.id === tab.id ? { ...file, original: tab.content } : file));
    }
  };
  const designateFile = async () => {
    if (!tab || !canWriteProject || !project) throw new Error('프로젝트 파일을 편집기에서 먼저 열어 주세요.');
    if (dirty(tab)) await save();
    window.dispatchEvent(new CustomEvent(assistantTarget === 'agent' ? AGENT_FILE_TARGET : PROJECT_FILE_DISCUSSION, { detail: { name: tab.name, projectId: project.id } }));
    setStatus(`${scopeLabel} 수정 파일로 지정했습니다. 오른쪽 ${assistantTarget === 'agent' ? 'Agent' : '채팅'}에 요청하면 이 파일에 저장합니다.`);
  };
  useEffect(() => {
    const request = () => { if (visible && assistantTarget === 'agent' && !locked) void run(designateFile); };
    window.addEventListener(REQUEST_AGENT_FILE, request);
    return () => window.removeEventListener(REQUEST_AGENT_FILE, request);
  }, [visible, assistantTarget, locked, tab, project]);
  const closeTab = (file: FileTab) => {
    if (streams.current.size) { setStatus('실시간 입력을 중지한 후 탭을 닫아 주세요.'); return; }
    if (dirty(file) && !window.confirm(`${file.name}의 저장하지 않은 편집을 버릴까요?`)) return;
    setTabs(current => current.filter(tab => tab.id !== file.id));
    if (activeId === file.id) setActiveId(tabs.filter(tab => tab.id !== file.id).at(-1)?.id ?? null);
    for (const [id, target] of selectionTargets.current) if (target.tabId === file.id) selectionTargets.current.delete(id);
    for (const [id, edit] of selectionUndo.current) if (edit.target.tabId === file.id) selectionUndo.current.delete(id);
    positions.current.delete(file.id);
  };
  const importSelection = async () => {
    if (!tab || mode === 'preview') return;
    rememberPosition();
    let start = 0;
    let end = tab.content.length;
    const saved = positions.current.get(tab.id);
    if (saved?.content === tab.content && saved.start !== saved.end) { start = saved.start; end = saved.end; }
    const text = tab.content.slice(start, end);
    if (!text.trim()) throw new Error('가져올 코드를 선택해 주세요.');
    const selection: CodeSelection = { id: crypto.randomUUID(), name: tab.name, startLine: tab.content.slice(0, start).split('\n').length,
      endLine: tab.content.slice(0, end).replace(/\n$/, '').split('\n').length, ...await compressSelection(text) };
    // Targets expire with their editor tab; saved conversations cannot overwrite a newly opened file.
    if (selectionTargets.current.size >= 100) selectionTargets.current.delete(selectionTargets.current.keys().next().value!);
    selectionTargets.current.set(selection.id, { tabId: tab.id, content: tab.content, start, end });
    window.dispatchEvent(new CustomEvent(assistantTarget === 'agent' ? IMPORT_AGENT_SELECTION : IMPORT_CODE_SELECTION, { detail: selection }));
    setStatus(`${tab.name} ${selection.startLine}~${selection.endLine}줄을 압축 첨부했습니다. 오른쪽 ${assistantTarget === 'agent' ? 'Agent' : '채팅'}에 수정 요청을 입력하세요.`);
  };
  useEffect(() => {
    const request = () => {
      if (!visible || assistantTarget !== 'agent' || locked) return;
      setOpen(true); setEditorOpen(true);
      if (!tab) { setStatus('파일을 먼저 열고 수정할 영역을 선택하세요.'); return; }
      void run(importSelection);
    };
    window.addEventListener(REQUEST_AGENT_SELECTION, request);
    return () => window.removeEventListener(REQUEST_AGENT_SELECTION, request);
  }, [visible, assistantTarget, locked, tab, mode]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.target as HTMLElement)?.closest('.agent-terminal')) return;
      if (!open || !visible || event.altKey || !(event.ctrlKey || event.metaKey) || !(event.code === 'KeyL' || event.key.toLowerCase() === 'l')) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (!locked && streamingTab === null) void run(importSelection);
    };
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  }, [open, visible, locked, streamingTab, tab, mode, assistantTarget]);
  useEffect(() => {
    const replace = (event: Event) => {
      const { selection, content, complete, agent, action, nextSelection, undoId } = (event as CustomEvent<CodeReplacement>).detail;
      if (!selectionTargets.current.has(selection.id) && !selectionUndo.current.has(undoId || selection.id)) return;
      if (action === 'undo') {
        const edit = selectionUndo.current.get(selection.id);
        const file = edit && tabsRef.current.find(file => file.id === edit.target.tabId);
        if (disabled || busy || streamingTab !== null) { complete('진행 중인 작업이 끝난 후 다시 시도해 주세요.'); return; }
        if (!edit || !file || file.content !== edit.after) { complete('문서가 변경되었거나 대상이 닫혀 되돌릴 수 없습니다.'); return; }
        tabsRef.current = tabsRef.current.map(current => current.id === file.id ? { ...current, content: edit.target.content } : current);
        setTabs(tabsRef.current); setActiveId(file.id); setOpen(true); setEditorOpen(true); setMode('edit');
        selectionTargets.current.delete(edit.nextId); selectionUndo.current.delete(selection.id);
        selectionTargets.current.set(selection.id, edit.target);
        setStatus('에이전트 수정을 되돌렸습니다. 같은 영역에 다시 수정 요청할 수 있습니다.');
        complete(); return;
      }
      const target = selectionTargets.current.get(selection.id);
      const file = target && tabsRef.current.find(file => file.id === target.tabId);
      if ((disabled && !agent) || busy || streamingTab !== null) { complete('진행 중인 작업이 끝난 후 다시 시도해 주세요.'); return; }
      if (!target || !file) { complete('대체 대상이 만료되었습니다. 파일을 열고 Ctrl+L로 다시 가져와 주세요.'); return; }
      if (file.content !== target.content) { complete('가져온 뒤 원문이 변경되었습니다. Ctrl+L로 다시 가져와 수정 요청해 주세요.'); return; }
      if (action === 'check') { complete(); return; }
      const code = file.content.includes('\r\n') ? content.replace(/\r?\n/g, '\r\n') : content;
      const replacement = file.content.slice(target.start, target.end).endsWith('\n') ? code : code.replace(/\r?\n$/, '');
      const updated = file.content.slice(0, target.start) + replacement + file.content.slice(target.end);
      try { validateFiles([{ name: file.name, content: updated }]); } catch (error) { complete(String(error)); return; }
      tabsRef.current = tabsRef.current.map(current => current.id === file.id ? { ...current, content: updated } : current);
      setTabs(tabsRef.current); setActiveId(file.id); setOpen(true); setEditorOpen(true); setMode('edit');
      selectionTargets.current.delete(selection.id);
      if (agent && nextSelection) {
        const root = undoId || target.undoRoot || selection.id;
        const previous = selectionUndo.current.get(root);
        if (selectionUndo.current.size >= 100 && !previous) selectionUndo.current.delete(selectionUndo.current.keys().next().value!);
        selectionUndo.current.set(root, { target: previous?.target || target, after: updated, nextId: nextSelection.id });
        selectionTargets.current.set(nextSelection.id, { tabId: file.id, content: updated, start: target.start, end: target.start + replacement.length, undoRoot: root });
      }
      setStatus('에이전트가 원래 문서의 선택 영역을 수정했습니다. 확인 후 Ctrl+S로 기존 파일에 저장하세요.');
      requestAnimationFrame(() => {
        const editor = editorRef.current;
        if (!editor) return;
        const start = updated.slice(0, target.start).replace(/\r\n/g, '\n').length;
        editor.setSelectionRange(start, start + replacement.replace(/\r\n/g, '\n').length);
        editor.scrollTop = Math.max(0, editorOffsetTop(editor, start) - 2 * (parseFloat(getComputedStyle(editor).lineHeight) || 24));
      });
      complete();
    };
    window.addEventListener(REPLACE_CODE_SELECTION, replace);
    return () => window.removeEventListener(REPLACE_CODE_SELECTION, replace);
  }, [disabled, busy, streamingTab]);
  useEffect(() => {
    const onOpen = (event: Event) => {
      const request = (event as CustomEvent<OpenCodeRequest>).detail || {};
      if (request.target ? request.target !== assistantTarget : !visible) return;
      if (request.toggle) { setOpen(current => !current); return; }
      setOpen(true); setStatus(''); setMode('code');
      if (request.newDocument) {
        if (streams.current.size) { setStatus('실시간 입력이 끝난 후 새 문서를 열어 주세요.'); return; }
        let number = 1;
        while (tabsRef.current.some(file => file.name === `문서-${number}.md`)) number++;
        try {
          addTab({ name: `문서-${number}.md`, content: '' }, 'generated', undefined, true, ++nextGroup);
          setEditorOpen(true); setMode('edit');
          if (assistantTarget === 'chat') window.dispatchEvent(new CustomEvent(CHAT_DOCUMENT_CREATED));
        }
        catch (error) { setStatus(String(error)); }
      }
      if (request.files) { try { const group = ++nextGroup; validateFiles(request.files).forEach(file => addTab(file, 'generated', undefined, false, group)); } catch (error) { setStatus(String(error)); } }
      if (request.projectFile && project) void run(() => readProject(request.projectFile!, project));
    };
    window.addEventListener(OPEN_CODE_WORKSPACE, onOpen);
    return () => window.removeEventListener(OPEN_CODE_WORKSPACE, onOpen);
  }, [project, visible]);
  useEffect(() => {
    const reveal = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId?: string }>).detail;
      if (assistantTarget === 'agent' && detail?.projectId === project?.id && project) { setOpen(true); setExplorerOpen(true); }
    };
    window.addEventListener(PROJECT_FILES_CHANGED, reveal);
    return () => window.removeEventListener(PROJECT_FILES_CHANGED, reveal);
  }, [assistantTarget, project?.id]);
  useEffect(() => {
    if (!open || !visible || !project) return;
    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || document.hidden) return;
      refreshing = true;
      try {
        for (const file of tabsRef.current.filter(file => file.project?.id === project.id && file.original !== null && !dirty(file))) {
          const content = await readProjectFile(project, file.name);
          if (!active) return;
          setTabs(current => current.map(latest => latest.id === file.id && latest.original === file.original && !dirty(latest) && latest.content !== content ? { ...latest, content, original: content } : latest));
        }
      } catch (error) { if (active) setStatus(String(error)); }
      finally { refreshing = false; }
    };
    refresh(); window.addEventListener(PROJECT_FILES_CHANGED, refresh);
    const timer = window.setInterval(refresh, 2500);
    window.addEventListener('focus', refresh);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener(PROJECT_FILES_CHANGED, refresh); window.removeEventListener('focus', refresh); };
  }, [open, visible, project]);
  useEffect(() => {
    if (!tabs.some(dirty)) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [tabs]);
  useEffect(() => {
    if (mode !== 'preview' || !tab || !isHtml) { setPreview(''); setPreviewWarnings([]); return; }
    let active = true;
    setPreview('');
    void htmlPreview(tab, async name => {
      const opened = tabs.find(file => file.name === name && file.project?.id === tab.project?.id && file.source === tab.source && file.group === tab.group);
      if (opened) return opened.content;
      if (tab.project && project?.id === tab.project.id) return readProjectFile(tab.project, name);
      throw new Error('참조 파일을 같은 작업실에서 먼저 열어 주세요.');
    }, false).then(result => { if (active) { setPreview(result.html); setPreviewWarnings(result.warnings); } }).catch(error => { if (active) setPreviewWarnings([String(error)]); });
    return () => { active = false; };
  }, [mode, tab?.content, tab?.id, project, tabs]);

  const language = fileLanguage(tab?.name || '');
  const highlighted = useMemo(() => {
    const content = tab?.content || '';
    if (content.length <= 200000 && hljs.getLanguage(language.language)) {
      try { return hljs.highlight(content, { language: language.language }).value; } catch { /* Plain text remains available for unsupported code. */ }
    }
    return content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }, [tab?.content, language.language]);
  useLayoutEffect(() => {
    const mirror = measureRef.current;
    const surface = mode === 'edit' ? editorRef.current : sourceRef.current?.closest('pre');
    if (!wrap || !mirror || !surface) { setLineMetrics([]); return; }
    const measure = () => {
      mirror.style.width = `${surface.clientWidth}px`;
      const children = Array.from(mirror.children) as HTMLElement[];
      let top = 0;
      const metrics = children.map(child => {
        const height = child.getBoundingClientRect().height;
        const line = { top, height }; top += height; return line;
      });
      setLineMetrics(metrics);
      surface.scrollLeft = 0;
      syncEditorScroll();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    return () => observer.disconnect();
  }, [wrap, tab?.content, tab?.id, mode, documentZoom, open, visible, editorOpen]);
  const changes = useMemo(() => changedLines(history?.baseline ?? tab?.original ?? '', tab?.content ?? ''), [tab?.content, tab?.original, historyVersion]);
  const shaded = useMemo(() => {
    // Keep highlight.js multiline token spans intact; line marks are positioned behind the text.
    return <span className="code-workspace__change-marks" aria-hidden="true">{Array.from(changes, line => <i key={line} style={{ top: wrap && lineMetrics[line] ? lineMetrics[line].top : `${line * 1.65}em`, height: wrap && lineMetrics[line] ? lineMetrics[line].height : undefined }} />)}</span>;
  }, [changes, wrap, lineMetrics]);
  const lineCount = tab?.content.split('\n').length || 1;
  const numbers = Array.from({ length: Math.min(lineCount, 20000) }, (_, index) => <span key={index} style={{ display: 'block', height: wrap && lineMetrics[index] ? lineMetrics[index].height : '1.65em' }}>{index + 1}</span>);

  const syncEditorScroll = () => {
    const editor = editorRef.current;
    if (!editor) return;
    if (numbersRef.current) numbersRef.current.scrollTop = editor.scrollTop;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = editor.scrollTop;
      highlightRef.current.scrollLeft = editor.scrollLeft;
    }
  };
  useLayoutEffect(() => { if (mode === 'edit') syncEditorScroll(); }, [mode, tab?.id, tab?.content, documentZoom]);
  useEffect(() => {
    const element = editorMainRef.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || !event.deltaY || !(event.target instanceof Element) || !event.target.closest('.code-workspace__code-area')) return;
      event.preventDefault(); event.stopPropagation();
      setDocumentZoom(current => Math.max(50, Math.min(300, current + (event.deltaY < 0 ? 10 : -10))));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, []);

  useEffect(() => { setPathTarget(null); }, [open, visible, project]);
  return <><section onContextMenu={event => {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-copy-path]');
    if (!element?.dataset.copyPath) return;
    event.preventDefault(); event.stopPropagation();
    const rect = element.getBoundingClientRect();
    setPathTarget({ path: element.dataset.copyPath, relative: element.dataset.relativePath === 'true', x: event.clientX || rect.left, y: event.clientY || rect.bottom, element });
  }} id={`code-workspace-panel-${assistantTarget}`} role="region" hidden={!open || !visible} className={`code-workspace code-workspace--docked${explorerOpen ? '' : ' is-explorer-collapsed'}${editorOpen ? '' : ' is-editor-collapsed'}`} aria-label="코드 작업실" style={{ flexBasis: editorOpen ? `${width}%` : explorerOpen ? '260px' : '64px' }} onKeyDown={event => {
    if (event.nativeEvent.isComposing) return;
    if (event.ctrlKey && event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k' && tab && !(event.target instanceof HTMLInputElement)) {
      event.preventDefault(); event.stopPropagation(); selectAllOccurrences(); return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase()) && tab && !(event.target instanceof HTMLInputElement)) {
      event.preventDefault(); event.stopPropagation(); undo(event.key.toLowerCase() === 'y' || event.shiftKey); return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && ['f', 'h'].includes(event.key.toLowerCase()) && tab) {
      event.preventDefault(); event.stopPropagation(); openSearch(event.key.toLowerCase() === 'h'); return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') { event.preventDefault(); event.stopPropagation(); if (!locked) void run(importSelection); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!locked) void run(save); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') { event.preventDefault(); if (!navigationLocked) inputRef.current?.click(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'w') { event.preventDefault(); if (tab && !locked) closeTab(tab); }
  }}>
    <header><div><strong>{scopeLabel} · Explorer</strong><small data-copy-path={project?.path} tabIndex={project ? 0 : undefined} title={project?.path}>{project?.path || (assistantTarget === 'chat' ? 'Chat에서 생성한 파일 · Agent 폴더와 별도' : 'Agent 작업 폴더를 선택하세요')}</small></div><button type="button" className="btn btn--ghost" onClick={() => setOpen(false)} aria-label="코드 작업실 닫기">닫기</button></header>
    <div className="code-workspace__dock-controls">
      <button type="button" className="btn btn--ghost" aria-expanded={explorerOpen} onClick={() => { if (explorerOpen && !editorOpen) setEditorOpen(true); setExplorerOpen(current => !current); }}>{explorerOpen ? 'Explorer 접기' : 'Explorer 펼치기'}</button>
      <button type="button" className="btn btn--ghost" aria-expanded={editorOpen} onClick={() => { if (editorOpen && !explorerOpen) setExplorerOpen(true); setEditorOpen(current => !current); }}>{editorOpen ? '편집기 접기' : '편집기 펼치기'}</button>
    </div>
    <div className="code-workspace__layout">
      <aside ref={explorerRef} hidden={!explorerOpen}>
        <div className="code-workspace__section-title">탐색기</div>
        <section className="code-workspace__connection" data-connected={Boolean(project)} aria-label="폴더 연결 상태">
          <strong>{project ? '● 폴더 연결됨' : '○ 폴더 미연결'}</strong>
          <span>{scopeLabel}</span>
          <small>{project?.path || '작업할 폴더를 아래에서 선택하세요.'}</small>
          {assistantTarget === 'agent' && <small>연결한 폴더가 Agent의 기본 작업 범위입니다.</small>}
        </section>
        <button type="button" className="btn btn--ghost" title="현재 펼쳐진 Explorer의 파일·폴더 경로를 표시 순서대로 복사합니다. 접힌 폴더 내부와 아직 불러오지 않은 항목은 제외합니다." onClick={() => void copyExplorer()}>Explorer 목록 복사</button>
        {native && <div className="code-workspace__project-actions">
          <button type="button" className="btn btn--ghost" disabled={assistantTarget !== 'agent' && locked} onClick={() => assistantTarget === 'agent' ? void chooseAgentFolder() : void run(async () => { const chosen = await selectProject(assistantTarget); if (chosen) { setProject(chosen, assistantTarget); setStatus(`${scopeLabel} 폴더를 연결했습니다. 다른 작업 공간의 폴더는 변경되지 않습니다.`); } })}>{scopeLabel} 폴더 열기</button>
          {assistantTarget === 'agent' && <button type="button" className="btn btn--ghost" disabled={!project} title={project ? `Windows 탐색기에서 열기: ${project.path}` : '먼저 Agent 작업 폴더를 연결하세요.'} onClick={() => {
            if (project) void openProjectFolder(project).then(() => setStatus('작업 폴더를 탐색기에서 열었습니다.')).catch(error => setStatus(`탐색기 열기 실패: ${String(error)}`));
          }}>탐색기로 열기</button>}
          {project && <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => void run(() => disconnectProject(assistantTarget))}>{scopeLabel} 폴더 연결 해제</button>}
        </div>}
        <div className="code-workspace__file-heading"><strong>파일 보기 · 편집</strong><small>파일 열기와 Agent 편집 대상 지정은 별개입니다.</small></div>
        <button type="button" className="btn btn--ghost code-workspace__open-file" disabled={navigationLocked} onClick={() => inputRef.current?.click()}>내 파일 열기</button>
        <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => void run(async () => { setBackups((await listHistories()).filter(saved => assistantTarget === 'chat' ? saved.key.startsWith('chat:') || saved.key.startsWith('document:') : saved.key.startsWith('agent:') || saved.key.startsWith('project:'))); })}>보관된 편집 복구</button>
        {backups && <div className="code-workspace__backups"><button type="button" className="btn btn--ghost" onClick={() => setBackups(null)}>복구 목록 닫기</button>{backups.length === 0 && <p>보관된 이력이 없습니다.</p>}{backups.map(saved => <button key={saved.key} type="button" className="code-workspace__file" disabled={locked} title={saved.key} onClick={() => {
          addTab({ name: saved.name, content: saved.content }, 'generated', undefined, true, ++nextGroup);
          const created = tabsRef.current.at(-1)!;
          persistHistory(created.id, { ...saved, key: `${assistantTarget}:document:${crypto.randomUUID()}` });
          setMode('edit'); setBackups(null); setStatus('보관 내용을 별도 탭으로 복구했습니다. 저장 위치를 선택해 저장하세요.');
        }}>{saved.name} · {new Date(saved.updated).toLocaleString()}</button>)}</div>}
        <input hidden type="file" multiple ref={inputRef} onChange={event => {
          const files = Array.from(event.target.files || []); event.target.value = '';
          void run(async () => {
            if (files.length > 100) throw new Error('파일은 최대 100개까지 열 수 있습니다.');
            const group = ++nextGroup;
            for (const file of files) {
              if (file.size > 5 * 1024 * 1024) throw new Error(`${file.name}: 최대 5MB까지 열 수 있습니다.`);
              const bytes = new Uint8Array(await file.arrayBuffer());
              if (bytes.includes(0)) throw new Error(`${file.name}: 텍스트 파일만 지원합니다.`);
              const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
              addTab(validateFiles([{ name: file.name, content }])[0], 'local', undefined, false, group);
            }
            setMode('code');
          });
        }} />
        {project ? <ProjectFileTree key={project.id} project={project} disabled={navigationLocked} visible={open && visible && explorerOpen} active={canWriteProject ? tab?.name : undefined} onError={setStatus} onOpen={name => void run(() => readProject(name, project))} /> : <><p>{scopeLabel} 폴더를 열면 이 공간에서만 파일을 수정·저장합니다.</p>{tabs.length > 0 && <FileTree paths={[...new Set(tabs.map(file => file.name))]} directories={[]} disabled={navigationLocked} active={tab?.name} onOpen={name => { const file = [...tabs].reverse().find(file => file.name === name); if (file) { setActiveId(file.id); setEditorOpen(true); setMode('edit'); } }} />}</>}
        {project && <div className="code-workspace__new-file"><label>새 폴더 경로<input aria-label="새 프로젝트 하위 폴더" value={folderName} disabled={locked} placeholder="예: src/components" onChange={event => setFolderName(event.target.value)} /></label><button type="button" className="btn btn--ghost" disabled={locked || !folderName.trim()} onClick={() => void run(async () => { await createProjectDirectory(project, folderName.trim()); setFolderName(''); setStatus('프로젝트 안에 새 폴더를 만들었습니다.'); })}>새 폴더 만들기</button></div>}
        <div className="code-workspace__new-file"><label>새 파일 경로<input aria-label="새 코드 파일 경로" placeholder="src/main.py" value={newName} disabled={locked} onChange={event => setNewName(event.target.value)} /></label><button type="button" className="btn btn--ghost" disabled={locked || !newName.trim()} onClick={() => {
          try { const file = validateFiles([{ name: newName.trim(), content: '' }])[0]; addTab(file, project ? 'project' : 'generated', project || undefined, true); setMode('edit'); setNewName(''); } catch (error) { setStatus(String(error)); }
        }}>새 파일</button></div>
      </aside>
      <div ref={editorMainRef} className="code-workspace__editor-main" hidden={!editorOpen} style={{ '--document-font-size': `${13 * documentZoom / 100}px` } as React.CSSProperties}>
        <div className="code-workspace__tabs" role="tablist" aria-label="열린 파일">
          {tabs.map(file => <div key={file.id} className={file.id === activeId ? 'is-active' : ''}><button data-copy-path={file.project ? projectLocation(file.project.path, file.name) : file.name} data-relative-path={file.project ? undefined : "true"} role="tab" aria-selected={file.id === activeId} type="button" title={file.name} onClick={() => { setActiveId(file.id); setMode('code'); setStatus(''); }}>{file.name.split('/').pop()}{dirty(file) ? ' *' : ''}</button><button type="button" aria-label={`${file.name} 탭 닫기`} onClick={() => closeTab(file)}>×</button></div>)}
        </div>
        {tab ? <>
          <div className="code-workspace__toolbar">
            <span data-copy-path={tab.project ? projectLocation(tab.project.path, tab.name) : tab.name} data-relative-path={tab.project ? undefined : "true"} tabIndex={0} title={tab.name}>{tab.name}</span>
            <button type="button" className="btn btn--ghost" aria-pressed={mode === 'code'} onClick={() => setMode('code')}>코드 보기</button>
            <button type="button" className="btn btn--ghost" aria-pressed={mode === 'edit'} disabled={locked} onClick={() => setMode('edit')}>편집</button>
            <button type="button" className="btn btn--ghost" title="저장하지 않은 변경을 포함해 현재 파일 전체를 복사합니다." onClick={() => void copyContent()}>전체 복사</button>
            <WrapButton /><button type="button" className="btn btn--ghost" disabled={mode === 'preview'} title="코드 보기 또는 편집창에서 선택한 내용을 복사합니다." onMouseDown={event => event.preventDefault()} onClick={() => void copyContent(true)}>선택 복사</button>
            <button type="button" className="btn btn--ghost" aria-label="문서 축소" disabled={mode === 'preview' || documentZoom <= 50} onClick={() => setDocumentZoom(current => Math.max(50, current - 10))}>−</button>
            <button type="button" className="btn btn--ghost" aria-label={`문서 배율 ${documentZoom}%, 클릭하여 100%로 초기화`} title="Ctrl+마우스 휠로 코드 보기·편집 글자 확대/축소 (50~300%). 클릭하면 100%로 초기화합니다." disabled={mode === 'preview'} onClick={() => setDocumentZoom(100)}>{documentZoom}%</button>
            <button type="button" className="btn btn--ghost" aria-label="문서 확대" disabled={mode === 'preview' || documentZoom >= 300} onClick={() => setDocumentZoom(current => Math.min(300, current + 10))}>+</button>
            <button type="button" className="btn btn--ghost" disabled={locked || !history?.cursor} onClick={() => undo()}>실행 취소 (Ctrl+Z)</button>
            <button type="button" className="btn btn--ghost" disabled={locked || !history || history.cursor >= history.edits.length} onClick={() => undo(true)}>다시 실행 (Ctrl+Y)</button>
            <button type="button" className="btn btn--ghost" disabled={locked || !history || history.baseline === tab.content} onClick={() => {
              if (history) { persistHistory(tab.id, { ...recordEdit(history, tab.content), baseline: tab.content }); setStatus('변경을 확정했습니다. 이전 원본과 Undo 기록은 유지됩니다. 디스크 저장은 Ctrl+S를 누르세요.'); }
            }}>변경 확정</button>
            <button type="button" className="btn btn--ghost" disabled={locked || !history} aria-expanded={historyOpen} onClick={() => setHistoryOpen(current => !current)}>편집 이력 · 복구</button>
            <button type="button" className="btn btn--ghost" disabled={locked || mode === 'preview'} onMouseDown={event => event.preventDefault()} onClick={selectAllOccurrences}>같은 항목 모두 선택 (Ctrl+Alt+K)</button>
            <button type="button" className="btn btn--ghost" onClick={() => openSearch(false)}>찾기 (Ctrl+F)</button>
            <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => openSearch(true)}>바꾸기 (Ctrl+H)</button>
            {isHtml && <button type="button" className="btn btn--ghost" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>HTML 미리보기</button>}
            {isMarkdown && <button type="button" className="btn btn--ghost" aria-label="PV · Markdown 미리보기" title="Markdown 문서를 렌더링해서 봅니다" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>PV</button>}
            <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => void run(save)}>{canWriteProject ? '파일 저장' : '다운로드로 저장'} (Ctrl+S)</button>
            <button type="button" className="btn btn--ghost" disabled={locked || mode === 'preview'} title="선택 영역을 압축 첨부합니다. 선택이 없으면 현재 파일을 가져옵니다. 최대 12,000자." onMouseDown={event => event.preventDefault()} onClick={() => void run(importSelection)}>선택 가져오기 (Ctrl+L)</button>
            {canWriteProject && <button type="button" className="btn btn--ghost" disabled={locked} title="현재 내용을 저장하고 AI가 직접 수정할 파일로 지정합니다" onClick={() => void run(designateFile)}>{assistantTarget === 'agent' ? '에이전트 파일 지정' : 'Chat 수정 파일 지정'}</button>}
            {native && <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => void run(async () => { setStatus(await saveFilesToProject([tab], assistantTarget)); })}>{scopeLabel} 폴더에 저장</button>}
            {tab.source === 'project' && canWriteProject && <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => {
              if (dirty(tab) && !window.confirm('저장하지 않은 편집을 버리고 디스크에서 다시 읽을까요?')) return;
              void run(async () => { const content = await readProjectFile(tab.project!, tab.name); setTabs(current => current.map(file => file.id === tab.id ? { ...file, content, original: content } : file)); setStatus('디스크에서 다시 읽었습니다.'); });
            }}>다시 읽기</button>}
          </div>
          {historyError && <div role="alert" className="code-workspace__history-error">{historyError}</div>}
          {historyOpen && history && <div className="code-workspace__history">
            <p>음영: 마지막 확정 이후 변경 · 삭제는 인접 줄에 표시 · 저장과 확정은 별도입니다. 최근 최대 2,000단계(변경 텍스트 약 20MB)를 보관합니다. 복구는 편집기에만 적용됩니다.</p>
            <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => restoreRevision(recordEdit(history, history.initial), '최초 원본으로 복구했습니다.')}>최초 원본 복구</button>
            <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => restoreRevision(recordEdit(history, history.baseline), '확정본으로 복구했습니다.')}>확정본 복구</button>
            <label>기록 시점<select aria-label="편집 이력 시점" disabled={locked} value={history.cursor} onChange={event => restoreRevision(moveHistory(history, Number(event.target.value)), '선택한 시점으로 복구했습니다.')}>
              <option value={0}>보관 시작</option>{history.edits.map((edit, index) => <option key={index} value={index + 1}>{index + 1} · {new Date(edit.at).toLocaleString()} · −{edit.removed.length} / +{edit.inserted.length}자</option>)}
            </select></label>
          </div>}
          {search && mode === 'edit' && <EditorSearch key={tab.id} content={tab.content} editor={editorRef} {...search} locked={locked} onEdit={applyEditorEdit} onClose={() => setSearch(null)} />}
          {mode === 'preview' && isMarkdown ? <div className="code-workspace__markdown-preview" role="region" aria-label={`${tab.name} Markdown 미리보기`} tabIndex={0}>
            {tab.content.trim() ? <MarkdownMessage content={tab.content} /> : <p className="code-workspace__markdown-empty">빈 Markdown 문서입니다. 편집에서 내용을 입력하세요.</p>}
          </div> : mode === 'preview' && isHtml ? <div className="code-workspace__preview">
            <p>HTML 구조와 CSS 스타일을 격리해 미리봅니다. JavaScript·서버 코드를 실행하려면 별도 실행 환경이 필요합니다.</p>
            {previewWarnings.length > 0 && <details><summary>불러오지 못한 참조 파일 ({previewWarnings.length})</summary><ul>{previewWarnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
            <iframe key={preview} title={`${tab.name} HTML 미리보기`} sandbox="" srcDoc={preview} />
          </div> : <div className={`code-workspace__code-area${wrap ? ' is-wrapped' : ''}`}>
            {wrap && <div ref={measureRef} className="code-workspace__wrap-measure" aria-hidden="true">{tab.content.replace(/\r\n/g, '\n').split('\n').map((line, index) => <div key={index}>{line || '\u200b'}</div>)}</div>}
            <pre className="code-workspace__numbers" aria-hidden="true" ref={numbersRef}>{numbers}</pre>
            {mode === 'edit' ? <div className="code-workspace__edit-layer">
              <pre aria-hidden="true" ref={highlightRef} className="code-workspace__source code-workspace__highlight"><span className="code-workspace__marked-source">{shaded}{multiSelection && multiSelection.tabId === tab.id && multiSelection.content === tab.content.replace(/\r\n/g, '\n') && <span className="code-workspace__multi-selections">{multiSelection.ranges.map((range, index) => <React.Fragment key={index}>{multiSelection.content.slice(index ? multiSelection.ranges[index - 1].end : 0, range.start)}<mark className={range.start === range.end ? 'is-caret' : undefined}>{multiSelection.content.slice(range.start, range.end)}</mark></React.Fragment>)}</span>}<code className={`hljs language-${language.language}`} dangerouslySetInnerHTML={{ __html: highlighted + '\n' }} /></span></pre>
              <textarea aria-label="코드 파일 내용" className="code-workspace__textarea" wrap={wrap ? 'soft' : 'off'} spellCheck={false} autoCapitalize="off" autoCorrect="off" ref={editorRef} disabled={locked} value={tab.content} onPointerDown={clearMultiSelection} onSelect={rememberPosition} onBlur={rememberPosition} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={event => { composing.current = false; handleEditorInput(event.currentTarget.value, event.currentTarget.selectionStart, event.currentTarget.selectionEnd); }} onScroll={syncEditorScroll} onChange={event => {
              handleEditorInput(event.target.value, event.target.selectionStart, event.target.selectionEnd);
            }} onKeyDown={event => {
              if (event.nativeEvent.isComposing || locked) return;
              if (multiRef.current && (event.key === 'Escape' || ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key) || ((event.ctrlKey || event.metaKey) && ['a', 'f', 'h'].includes(event.key.toLowerCase())))) {
                clearMultiSelection();
                if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setStatus('다중 선택을 해제했습니다.'); return; }
              }
              if (event.key === 'Tab' && multiRef.current) {
                event.preventDefault(); document.execCommand('insertText', false, '  '); return;
              }
              if (event.altKey && !event.ctrlKey && !event.metaKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && (!event.shiftKey || event.key === 'ArrowDown')) {
                event.preventDefault(); event.stopPropagation();
                const target = event.currentTarget;
                const edit = editLines(target.value, target.selectionStart, target.selectionEnd, event.shiftKey ? 'duplicate' : event.key === 'ArrowUp' ? 'up' : 'down');
                if (edit) applyEditorEdit(edit);
                return;
              }
              if (event.key !== 'Tab') return;
              event.preventDefault(); const target = event.currentTarget; const start = target.selectionStart; const end = target.selectionEnd;
              applyEditorEdit({ content: target.value.slice(0, start) + '  ' + target.value.slice(end), start: start + 2, end: start + 2 });
            }} /></div> : <pre className="code-workspace__source" tabIndex={0} onMouseUp={event => event.currentTarget.focus({ preventScroll: true })} onScroll={event => { if (numbersRef.current) numbersRef.current.scrollTop = event.currentTarget.scrollTop; }}><span className="code-workspace__marked-source">{shaded}<code ref={sourceRef} className={`hljs language-${language.language}`} dangerouslySetInnerHTML={{ __html: highlighted }} /></span></pre>}
          </div>}
          <footer><span>{language.label} · UTF-8 · {lineCount} 줄 · {new TextEncoder().encode(tab.content).length.toLocaleString()} bytes</span><span>{dirty(tab) ? '저장하지 않은 변경' : '열린 내용'} · {canWriteProject ? '프로젝트 파일' : '다운로드로 저장 가능'}</span></footer>
        </> : <div className="code-workspace__empty"><h3>파일을 열어 내용을 확인하세요</h3><p>왼쪽 탐색기 또는 내 파일 열기로 Python, JavaScript, HTML, CSS, 텍스트, 배치 파일 등을 열 수 있습니다.</p><p>생성된 답변의 파일 열기 버튼에서도 이 작업실을 사용할 수 있습니다.</p></div>}
      </div>
    </div>
    {pathTarget && <FilePathMenu target={pathTarget} onClose={closePathMenu} onStatus={setStatus} />}
    <div className="code-workspace__status" role="status">{status}</div>
  </section>
    <div className={`code-workspace__resizer${resizing ? ' is-resizing' : ''}`} hidden={!open || !visible || !editorOpen}
      role="separator" aria-label="작업실 너비 조절" aria-orientation="vertical" aria-controls={`code-workspace-panel-${assistantTarget}`}
      aria-valuemin={40} aria-valuemax={75} aria-valuenow={Math.round(width)} aria-valuetext={`${Math.round(width)}%`}
      tabIndex={0} title="좌우로 드래그하여 너비 조절 · 방향키로 조절 · 두 번 클릭하여 초기화"
      onPointerDown={event => {
        if (event.button !== 0) return;
        const handle = event.currentTarget;
        const panel = handle.previousElementSibling;
        const container = handle.parentElement;
        if (!panel || !container) return;
        event.preventDefault();
        handle.focus({ preventScroll: true });
        handle.setPointerCapture(event.pointerId);
        resizeStart.current = { x: event.clientX, width: panel.getBoundingClientRect().width, containerWidth: container.getBoundingClientRect().width };
        setResizing(true);
      }}
      onPointerMove={event => {
        const start = resizeStart.current;
        if (!start || !event.currentTarget.hasPointerCapture(event.pointerId) || !start.containerWidth) return;
        setWidth(Math.max(40, Math.min(75, (start.width + event.clientX - start.x) / start.containerWidth * 100)));
      }}
      onPointerUp={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        resizeStart.current = null;
        setResizing(false);
      }}
      onPointerCancel={() => { resizeStart.current = null; setResizing(false); }}
      onLostPointerCapture={() => { resizeStart.current = null; setResizing(false); }}
      onDoubleClick={() => setWidth(60)}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const step = event.shiftKey ? 5 : 1;
        setWidth(current => event.key === 'Home' ? 40 : event.key === 'End' ? 75 : Math.max(40, Math.min(75, current + (event.key === 'ArrowRight' ? step : -step))));
      }}><span aria-hidden="true" /></div>
  </>;
}
