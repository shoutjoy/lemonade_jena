import React, { useEffect, useMemo, useRef, useState } from 'react';
import hljs from 'highlight.js';
import { validateFiles, saveGeneratedFile, type GeneratedFile } from '../features/chatHistory/generatedFiles';
import { fileLanguage, htmlPreview, OPEN_CODE_WORKSPACE, type OpenCodeRequest } from '../features/chatHistory/codeWorkspace';
import { listProjectFiles, PROJECT_FILES_CHANGED, readProjectFile, saveFilesToProject, useProject, writeProjectFiles, type Project } from '../features/chatHistory/projectWorkspace';
import '../styles/hljs-styles.css';
import './CodeWorkspace.css';

interface FileTab extends GeneratedFile { id: number; group?: number; original: string | null; project?: Project; source: 'project' | 'generated' | 'local' }
interface Tree { files: string[]; folders: Map<string, Tree> }
let nextTab = 0;
let nextGroup = 0;
const dirty = (tab: FileTab) => tab.content !== (tab.original ?? '');

function FileTree({ paths, onOpen, disabled }: { paths: string[]; onOpen: (name: string) => void; disabled: boolean }) {
  const root = useMemo(() => {
    const root: Tree = { files: [], folders: new Map() };
    for (const path of paths) {
      const parts = path.split('/');
      let node = root;
      for (const part of parts.slice(0, -1)) { if (!node.folders.has(part)) node.folders.set(part, { files: [], folders: new Map() }); node = node.folders.get(part)!; }
      node.files.push(path);
    }
    return root;
  }, [paths]);
  const render = (node: Tree): React.ReactNode => <>
    {Array.from(node.folders).map(([folder, child]) => <details key={folder} open className="code-workspace__folder"><summary>{folder}</summary><div>{render(child)}</div></details>)}
    {node.files.map(name => <button key={name} type="button" className="code-workspace__file" title={name} disabled={disabled} onClick={() => onOpen(name)}><span aria-hidden="true">{name.split('.').pop()?.toUpperCase()}</span>{name.split('/').pop()}</button>)}
  </>;
  return <nav aria-label="프로젝트 탐색기">{render(root)}</nav>;
}

export default function CodeWorkspace({ disabled }: { disabled: boolean }) {
  const project = useProject();
  const [open, setOpen] = useState(false);
  const [tabs, setTabs] = useState<FileTab[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'code' | 'edit' | 'preview'>('code');
  const [newName, setNewName] = useState('');
  const [preview, setPreview] = useState('');
  const [previewWarnings, setPreviewWarnings] = useState<string[]>([]);
  const dialogRef = useRef<HTMLDialogElement>(null);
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

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setStatus('');
    try { await action(); } catch (error) { setStatus(String(error)); } finally { setBusy(false); }
  };
  const addTab = (file: GeneratedFile, source: FileTab['source'], fileProject?: Project, isNew = false, group?: number) => {
    const existing = tabsRef.current.find(tab => tab.name === file.name && tab.source === source && tab.project?.id === fileProject?.id && (source === 'project' || (tab.group === group && tab.original === file.content)));
    if (existing) { setActiveId(existing.id); return; }
    if (tabsRef.current.length >= 100) throw new Error('열린 파일은 최대 100개입니다. 사용하지 않는 탭을 닫아 주세요.');
    const created = { ...file, source, group, project: fileProject, original: isNew ? null : file.content, id: ++nextTab };
    tabsRef.current = [...tabsRef.current, created];
    setTabs(tabsRef.current); setActiveId(created.id);
  };
  const readProject = async (name: string, selected: Project) => {
    const content = await readProjectFile(selected, name);
    addTab({ name, content }, 'project', selected);
    setMode('code');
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
      setOpen(true); setStatus(''); setMode('code');
      if (request.files) { try { const group = ++nextGroup; validateFiles(request.files).forEach(file => addTab(file, 'generated', undefined, false, group)); } catch (error) { setStatus(String(error)); } }
      if (request.projectFile && project) void run(() => readProject(request.projectFile!, project));
    };
    window.addEventListener(OPEN_CODE_WORKSPACE, onOpen);
    return () => window.removeEventListener(OPEN_CODE_WORKSPACE, onOpen);
  }, [project]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);
  useEffect(() => {
    if (!open || !project) { setPaths([]); return; }
    let active = true;
    const refresh = () => void listProjectFiles(project).then(result => {
      if (active) { setPaths(result.files); if (result.truncated) setStatus('파일 목록 일부만 표시합니다 (최대 1,000개 / 12단계).'); }
    }).catch(error => { if (active) setStatus(String(error)); });
    refresh(); window.addEventListener(PROJECT_FILES_CHANGED, refresh);
    return () => { active = false; window.removeEventListener(PROJECT_FILES_CHANGED, refresh); };
  }, [open, project]);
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

  return <dialog className="code-workspace" aria-label="코드 작업실" ref={dialogRef} onCancel={event => { event.preventDefault(); setOpen(false); }} onKeyDown={event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!locked) void run(save); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') { event.preventDefault(); if (!locked) inputRef.current?.click(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'w') { event.preventDefault(); if (tab && !locked) closeTab(tab); }
  }}>
    <header><div><strong>코드 작업실</strong><small>{project?.path || '생성 파일 · 로컬 문서'}</small></div><button type="button" className="btn btn--ghost" onClick={() => setOpen(false)} aria-label="코드 작업실 닫기">닫기</button></header>
    <div className="code-workspace__layout">
      <aside>
        <div className="code-workspace__section-title">탐색기</div>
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
        {project ? <FileTree paths={paths} disabled={locked} onOpen={name => void run(() => readProject(name, project))} /> : <p>프로젝트 폴더를 선택하면 파일 트리가 표시됩니다.</p>}
        <div className="code-workspace__new-file"><label>새 파일 경로<input aria-label="새 코드 파일 경로" placeholder="src/main.py" value={newName} disabled={locked} onChange={event => setNewName(event.target.value)} /></label><button type="button" className="btn btn--ghost" disabled={locked || !newName.trim()} onClick={() => {
          try { const file = validateFiles([{ name: newName.trim(), content: '' }])[0]; addTab(file, project ? 'project' : 'generated', project || undefined, true); setMode('edit'); setNewName(''); } catch (error) { setStatus(String(error)); }
        }}>새 파일</button></div>
      </aside>
      <main>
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
      </main>
    </div>
    <div className="code-workspace__status" role="status">{status}</div>
  </dialog>;
}
