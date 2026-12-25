import React, { useEffect, useMemo, useRef, useState } from 'react';
import hljs from 'highlight.js';
import { validateFiles, saveGeneratedFile, type GeneratedFile } from '../features/chatHistory/generatedFiles';
import { fileLanguage, htmlPreview, OPEN_CODE_WORKSPACE, PROJECT_FILE_DISCUSSION, type OpenCodeRequest } from '../features/chatHistory/codeWorkspace';
import { createProjectDirectory, disconnectProject, listProjectFiles, PROJECT_FILES_CHANGED, readProjectFile, restoreRememberedProject, saveFilesToProject, selectProject, setActiveProjectFile, setProject, useProject, writeProjectFiles, type Project } from '../features/chatHistory/projectWorkspace';
import '../styles/hljs-styles.css';
import './CodeWorkspace.css';

interface FileTab extends GeneratedFile { id: number; group?: number; original: string | null; project?: Project; source: 'project' | 'generated' | 'local' }
interface Tree { files: string[]; folders: Map<string, Tree> }
let nextTab = 0;
let nextGroup = 0;
const dirty = (tab: FileTab) => tab.original === null || tab.content !== tab.original;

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
    }}><summary title={path}>{folder}</summary><div>{render(child, path + '/')}</div></details>; })}
    {node.files.map(name => <button key={name} type="button" className={`code-workspace__file${name === active ? ' is-active' : ''}`} aria-current={name === active ? 'true' : undefined} title={name} disabled={disabled} onClick={() => onOpen(name)}><span aria-hidden="true">{name.split('.').pop()?.toUpperCase()}</span>{name.split('/').pop()}</button>)}
  </>;
  return <><button type="button" className="btn btn--ghost" onClick={() => setExpanded(new Set())}>모든 폴더 접기</button><nav aria-label="프로젝트 탐색기">{render(root)}</nav></>;
}

export default function CodeWorkspace({ disabled, visible = true }: { disabled: boolean; visible?: boolean }) {
  const project = useProject();
  const [open, setOpen] = useState(false);
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const [directories, setDirectories] = useState<string[]>([]);
  const [explorerOpen, setExplorerOpen] = useState(true);
  const [editorOpen, setEditorOpen] = useState(true);
  const [folderName, setFolderName] = useState('');
  const [width, setWidth] = useState(60);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'code' | 'edit' | 'preview'>('code');
  const [newName, setNewName] = useState('');
  const [preview, setPreview] = useState('');
  const [previewWarnings, setPreviewWarnings] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const numbersRef = useRef<HTMLPreElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const tab = tabs.find(file => file.id === activeId);
  const locked = disabled || busy;
  const native = Boolean(window.__TAURI_INTERNALS__);
  const isHtml = Boolean(tab && /\.html?$/i.test(tab.name));
  const canWriteProject = Boolean(tab?.project && tab.project.id === project?.id);

  useEffect(() => {
    void restoreRememberedProject().then(restored => { if (restored) setOpen(true); }).catch(error => { setStatus(String(error)); });
  }, []);
  useEffect(() => { if (tab?.project && canWriteProject) setActiveProjectFile(tab.project.id, tab.name); else setActiveProjectFile(null); }, [tab?.id, project]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setStatus('');
    try { await action(); } catch (error) { setStatus(String(error)); } finally { setBusy(false); }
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
    setMode('edit');
  };
  const save = async () => {
    if (!tab) return;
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
  const closeTab = (file: FileTab) => {
    if (dirty(file) && !window.confirm(`${file.name}의 저장하지 않은 편집을 버릴까요?`)) return;
    setTabs(current => current.filter(tab => tab.id !== file.id));
    if (activeId === file.id) setActiveId(tabs.filter(tab => tab.id !== file.id).at(-1)?.id ?? null);
  };
  useEffect(() => {
    const onOpen = (event: Event) => {
      const request = (event as CustomEvent<OpenCodeRequest>).detail || {};
      if (request.toggle) { setOpen(current => !current); return; }
      setOpen(true); setStatus(''); setMode('code');
      if (request.files) { try { const group = ++nextGroup; validateFiles(request.files).forEach(file => addTab(file, 'generated', undefined, false, group)); } catch (error) { setStatus(String(error)); } }
      if (request.projectFile && project) void run(() => readProject(request.projectFile!, project));
    };
    window.addEventListener(OPEN_CODE_WORKSPACE, onOpen);
    return () => window.removeEventListener(OPEN_CODE_WORKSPACE, onOpen);
  }, [project]);
  useEffect(() => {
    if (!open || !visible || !project) { setPaths([]); setDirectories([]); return; }
    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || document.hidden) return;
      refreshing = true;
      try {
        const result = await listProjectFiles(project);
        if (!active) return;
        setPaths(current => JSON.stringify(current) === JSON.stringify(result.files) ? current : result.files);
        setDirectories(current => JSON.stringify(current) === JSON.stringify(result.directories || []) ? current : result.directories || []);
        if (result.truncated) setStatus('파일·폴더 목록 일부만 표시합니다 (최대 1,000개 / 12단계).');
        for (const file of tabsRef.current.filter(file => file.project?.id === project.id && file.original !== null && !dirty(file))) {
          if (!result.files.includes(file.name)) continue;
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
  const lineCount = tab?.content.split('\n').length || 1;
  const numbers = Array.from({ length: Math.min(lineCount, 20000) }, (_, index) => index + 1).join('\n');

  return <section id="code-workspace-panel" role="region" hidden={!open || !visible} className={`code-workspace code-workspace--docked${explorerOpen ? '' : ' is-explorer-collapsed'}${editorOpen ? '' : ' is-editor-collapsed'}`} aria-label="코드 작업실" style={{ flexBasis: editorOpen ? `${width}%` : explorerOpen ? '260px' : '64px' }} onKeyDown={event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!locked) void run(save); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') { event.preventDefault(); if (!locked) inputRef.current?.click(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'w') { event.preventDefault(); if (tab && !locked) closeTab(tab); }
  }}>
    <header><div><strong>Explorer · 코드 작업실</strong><small title={project?.path}>{project?.path || '생성 파일 · 로컬 문서'}</small></div><button type="button" className="btn btn--ghost" onClick={() => setOpen(false)} aria-label="코드 작업실 닫기">닫기</button></header>
    <div className="code-workspace__dock-controls">
      <button type="button" className="btn btn--ghost" aria-expanded={explorerOpen} onClick={() => { if (explorerOpen && !editorOpen) setEditorOpen(true); setExplorerOpen(current => !current); }}>{explorerOpen ? 'Explorer 접기' : 'Explorer 펼치기'}</button>
      <button type="button" className="btn btn--ghost" aria-expanded={editorOpen} onClick={() => { if (editorOpen && !explorerOpen) setExplorerOpen(true); setEditorOpen(current => !current); }}>{editorOpen ? '편집기 접기' : '편집기 펼치기'}</button>
      {editorOpen && <label>너비<input type="range" aria-label="작업실 너비" min="40" max="75" value={width} onChange={event => setWidth(Number(event.target.value))} /></label>}
    </div>
    <div className="code-workspace__layout">
      <aside hidden={!explorerOpen}>
        <div className="code-workspace__section-title">탐색기</div>
        {native && <div className="code-workspace__project-actions">
          <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => void run(async () => { const chosen = await selectProject(); if (chosen) { setProject(chosen); setStatus('로컬 프로젝트 폴더를 연결했습니다. 파일을 선택해 바로 수정하세요.'); } })}>프로젝트 폴더 열기</button>
          {project && <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => void run(disconnectProject)}>프로젝트 연결 해제</button>}
        </div>}
        <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => inputRef.current?.click()}>내 파일 열기</button>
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
        {project ? <FileTree key={project.id} paths={paths} directories={directories} disabled={locked} active={canWriteProject ? tab?.name : undefined} onOpen={name => void run(() => readProject(name, project))} /> : <><p>로컬 프로젝트 폴더를 열면 원래 파일을 직접 수정·저장합니다.</p>{tabs.length > 0 && <FileTree paths={[...new Set(tabs.map(file => file.name))]} directories={[]} disabled={locked} active={tab?.name} onOpen={name => { const file = [...tabs].reverse().find(file => file.name === name); if (file) { setActiveId(file.id); setEditorOpen(true); setMode('edit'); } }} />}</>}
        {project && <div className="code-workspace__new-file"><label>새 폴더 경로<input aria-label="새 프로젝트 하위 폴더" value={folderName} disabled={locked} placeholder="예: src/components" onChange={event => setFolderName(event.target.value)} /></label><button type="button" className="btn btn--ghost" disabled={locked || !folderName.trim()} onClick={() => void run(async () => { await createProjectDirectory(project, folderName.trim()); setFolderName(''); setStatus('프로젝트 안에 새 폴더를 만들었습니다.'); })}>새 폴더 만들기</button></div>}
        <div className="code-workspace__new-file"><label>새 파일 경로<input aria-label="새 코드 파일 경로" placeholder="src/main.py" value={newName} disabled={locked} onChange={event => setNewName(event.target.value)} /></label><button type="button" className="btn btn--ghost" disabled={locked || !newName.trim()} onClick={() => {
          try { const file = validateFiles([{ name: newName.trim(), content: '' }])[0]; addTab(file, project ? 'project' : 'generated', project || undefined, true); setMode('edit'); setNewName(''); } catch (error) { setStatus(String(error)); }
        }}>새 파일</button></div>
      </aside>
      <div className="code-workspace__editor-main" hidden={!editorOpen}>
        <div className="code-workspace__tabs" role="tablist" aria-label="열린 파일">
          {tabs.map(file => <div key={file.id} className={file.id === activeId ? 'is-active' : ''}><button role="tab" aria-selected={file.id === activeId} type="button" title={file.name} onClick={() => { setActiveId(file.id); setMode('code'); setStatus(''); }}>{file.name.split('/').pop()}{dirty(file) ? ' *' : ''}</button><button type="button" aria-label={`${file.name} 탭 닫기`} onClick={() => closeTab(file)}>×</button></div>)}
        </div>
        {tab ? <>
          <div className="code-workspace__toolbar">
            <span title={tab.name}>{tab.name}</span>
            <button type="button" className="btn btn--ghost" aria-pressed={mode === 'code'} onClick={() => setMode('code')}>코드 보기</button>
            <button type="button" className="btn btn--ghost" aria-pressed={mode === 'edit'} disabled={locked} onClick={() => setMode('edit')}>편집</button>
            {isHtml && <button type="button" className="btn btn--ghost" aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}>HTML 미리보기</button>}
            <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => void run(save)}>{canWriteProject ? '파일 저장' : '다운로드로 저장'} (Ctrl+S)</button>
            {canWriteProject && <button type="button" className="btn btn--ghost" disabled={locked || dirty(tab) || tab.original === null} title="저장된 파일을 AI와 함께 수정합니다" onClick={() => { window.dispatchEvent(new CustomEvent(PROJECT_FILE_DISCUSSION, { detail: { name: tab.name, projectId: project!.id } })); setStatus('오른쪽 채팅에 수정 요청을 입력하세요. AI가 저장한 변경은 이 편집기에 반영됩니다.'); }}>AI에 수정 요청</button>}
            {native && <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => void run(async () => { setStatus(await saveFilesToProject([tab])); })}>프로젝트 폴더에 저장</button>}
            {tab.source === 'project' && canWriteProject && <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => {
              if (dirty(tab) && !window.confirm('저장하지 않은 편집을 버리고 디스크에서 다시 읽을까요?')) return;
              void run(async () => { const content = await readProjectFile(tab.project!, tab.name); setTabs(current => current.map(file => file.id === tab.id ? { ...file, content, original: content } : file)); setStatus('디스크에서 다시 읽었습니다.'); });
            }}>다시 읽기</button>}
          </div>
          {mode === 'preview' && isHtml ? <div className="code-workspace__preview">
            <p>HTML 구조와 CSS 스타일을 격리해 미리봅니다. JavaScript·서버 코드를 실행하려면 별도 실행 환경이 필요합니다.</p>
            {previewWarnings.length > 0 && <details><summary>불러오지 못한 참조 파일 ({previewWarnings.length})</summary><ul>{previewWarnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
            <iframe title={`${tab.name} HTML 미리보기`} sandbox="" srcDoc={preview} />
          </div> : <div className="code-workspace__code-area">
            <pre className="code-workspace__numbers" aria-hidden="true" ref={numbersRef}>{numbers}</pre>
            {mode === 'edit' ? <textarea aria-label="코드 파일 내용" className="code-workspace__textarea" wrap="off" spellCheck={false} ref={editorRef} disabled={locked} value={tab.content} onScroll={event => { if (numbersRef.current) numbersRef.current.scrollTop = event.currentTarget.scrollTop; }} onChange={event => {
              const content = event.target.value; setTabs(current => current.map(file => file.id === tab.id ? { ...file, content } : file));
            }} onKeyDown={event => {
              if (event.key !== 'Tab') return;
              event.preventDefault(); const target = event.currentTarget; const start = target.selectionStart; const end = target.selectionEnd;
              const content = tab.content.slice(0, start) + '  ' + tab.content.slice(end);
              setTabs(current => current.map(file => file.id === tab.id ? { ...file, content } : file));
              requestAnimationFrame(() => { target.selectionStart = target.selectionEnd = start + 2; });
            }} /> : <pre className="code-workspace__source" onScroll={event => { if (numbersRef.current) numbersRef.current.scrollTop = event.currentTarget.scrollTop; }}><code className={`hljs language-${language.language}`} dangerouslySetInnerHTML={{ __html: highlighted }} /></pre>}
          </div>}
          <footer><span>{language.label} · UTF-8 · {lineCount} 줄 · {new TextEncoder().encode(tab.content).length.toLocaleString()} bytes</span><span>{dirty(tab) ? '저장하지 않은 변경' : '열린 내용'} · {canWriteProject ? '프로젝트 파일' : '다운로드로 저장 가능'}</span></footer>
        </> : <div className="code-workspace__empty"><h3>파일을 열어 내용을 확인하세요</h3><p>왼쪽 탐색기 또는 내 파일 열기로 Python, JavaScript, HTML, CSS, 텍스트, 배치 파일 등을 열 수 있습니다.</p><p>생성된 답변의 파일 열기 버튼에서도 이 작업실을 사용할 수 있습니다.</p></div>}
      </div>
    </div>
    <div className="code-workspace__status" role="status">{status}</div>
  </section>;
}
