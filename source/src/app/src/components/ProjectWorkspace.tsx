import { WrappedTextarea } from './WordWrap';
import React, { useEffect, useState } from 'react';
import { openCodeWorkspace } from '../features/chatHistory/codeWorkspace';
import { createProjectFolder, disconnectProject, listProjectFiles, PROJECT_FILES_CHANGED, readProjectFile, selectProject, setProject, useProject, writeProjectFiles } from '../features/chatHistory/projectWorkspace';
import './ProjectWorkspace.css';

export default function ProjectWorkspace({ disabled }: { disabled: boolean }) {
  const project = useProject();
  const [files, setFiles] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [original, setOriginal] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const locked = disabled || busy;
  const dirty = editing && content !== (original ?? '');
  const canDiscard = () => !dirty || window.confirm('저장하지 않은 편집 내용을 버릴까요?');
  const reset = () => { setName(''); setContent(''); setOriginal(null); setEditing(false); };
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setStatus('');
    try { await action(); } catch (error) { setStatus(String(error)); } finally { setBusy(false); }
  };
  const refresh = async () => {
    if (!project) return;
    const result = await listProjectFiles(project);
    setFiles(result.files);
    if (result.truncated) setStatus('파일 목록 일부만 표시합니다 (최대 1,000개 / 12단계).');
  };
  useEffect(() => {
    let active = true;
    reset();
    const update = () => {
      if (!project) { setFiles([]); return; }
      void listProjectFiles(project).then(result => {
        if (active) { setFiles(result.files); if (result.truncated) setStatus('파일 목록 일부만 표시합니다 (최대 1,000개 / 12단계).'); }
      }).catch(error => { if (active) setStatus(String(error)); });
    };
    update();
    window.addEventListener(PROJECT_FILES_CHANGED, update);
    return () => { active = false; window.removeEventListener(PROJECT_FILES_CHANGED, update); };
  }, [project]);

  if (!window.__TAURI_INTERNALS__) return <button type="button" className="btn btn--ghost" onClick={() => openCodeWorkspace({ target: 'agent' })}>코드 작업실 열기</button>;
  return <details className="project-workspace">
    <summary>프로젝트 폴더{project ? ` · ${project.path}` : ' · 폴더에 앱 만들기·수정'}</summary>
    <p>폴더를 선택하면 AI와 Explorer가 같은 로컬 파일을 읽고 생성·수정합니다. 마지막 프로젝트는 앱을 다시 열 때 복원됩니다.</p>
    <div className="project-workspace__actions">
      <button type="button" className="btn btn--ghost" onClick={() => openCodeWorkspace({ target: 'agent' })}>코드 작업실 열기</button>
      <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => {
        if (!canDiscard()) return;
        void run(async () => { const chosen = await selectProject(); if (chosen) { reset(); setProject(chosen); } });
      }}>폴더 선택</button>
      {project && <>
        <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => { if (canDiscard()) void run(async () => { await disconnectProject(); reset(); }); }}>폴더 연결 해제</button>
        <input aria-label="새 프로젝트 폴더 이름" placeholder="새 하위 폴더 이름" value={folderName} disabled={locked} onChange={e => setFolderName(e.target.value)} />
        <button type="button" className="btn btn--ghost" disabled={locked || !folderName.trim()} onClick={() => {
          if (!canDiscard()) return;
          void run(async () => { const created = await createProjectFolder(project, folderName.trim()); reset(); setFolderName(''); setProject(created); setStatus('새 프로젝트 폴더를 만들고 선택했습니다.'); });
        }}>새 폴더 만들고 선택</button>
      </>}
    </div>
    {project && <>
      <p className="project-workspace__path">{project.path}</p>
      <p>아래 간단 목록은 축약됩니다. Explorer에서는 숨김 항목·의존성·빌드 폴더를 포함해 모든 항목을 탐색할 수 있습니다.</p>
      <div className="project-workspace__actions">
        <select aria-label="프로젝트 파일" value={original !== null ? name : ''} disabled={locked} onChange={e => {
          const filename = e.target.value;
          if (!filename || !canDiscard()) return;
          void run(async () => { const text = await readProjectFile(project, filename); setName(filename); setContent(text); setOriginal(text); setEditing(true); });
        }}>
          <option value="">파일을 선택해 열기 ({files.length})</option>
          {files.map(file => <option key={file} value={file}>{file}</option>)}
        </select>
        <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => void run(refresh)}>목록 새로고침</button>
        <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => { if (canDiscard()) { reset(); setEditing(true); } }}>새 파일</button>
      </div>
      {editing && <div className="project-workspace__editor">
        <label>파일 경로<input aria-label="프로젝트 파일 경로" placeholder="예: src/main.py" value={name} readOnly={original !== null} disabled={locked} onChange={e => setName(e.target.value)} /></label>
        <WrappedTextarea aria-label="프로젝트 파일 내용" spellCheck={false} value={content} disabled={locked} onChange={e => setContent(e.target.value)} />
        <button type="button" className="btn btn--ghost" disabled={locked || !name.trim()} onClick={() => void run(async () => {
          await writeProjectFiles(project, [{ name, content, expectedContent: original }]); setOriginal(content); setStatus(`${name} 저장 완료`); await refresh();
        })}>파일 저장{dirty ? ' *' : ''}</button>
        <button type="button" className="btn btn--ghost" disabled={locked} onClick={() => { if (canDiscard()) reset(); }}>편집 닫기</button>
      </div>}
    </>}
    <p role="status">{status}</p>
  </details>;
}
