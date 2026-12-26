import { WrappedPre } from './WordWrap';
import React, { useEffect, useState } from 'react';
import { replaceCodeSelection, type CodeSelection } from '../features/chatHistory/codeSelection';
import FileDownloadButton from './FileDownloadButton';
import { openCodeWorkspace } from '../features/chatHistory/codeWorkspace';
import { restoreChatExportFolder, selectChatExportFolder, saveChatFilesInNewFolder, type Project } from '../features/chatHistory/projectWorkspace';
import { generatedFilesZip, saveDownload, saveGeneratedFile, validateFiles, type GeneratedFile } from '../features/chatHistory/generatedFiles';

export default function GeneratedFiles({ files, codeTarget, disabled }: { files: GeneratedFile[]; codeTarget?: CodeSelection; disabled?: boolean }) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [replacement, setReplacement] = useState<GeneratedFile>();
  const [folderOpen, setFolderOpen] = useState(false);
  const [baseFolder, setBaseFolder] = useState<Project | null>(null);
  const [folderName, setFolderName] = useState('');
  useEffect(() => {
    if (!folderOpen || !window.__TAURI_INTERNALS__) return;
    let active = true;
    restoreChatExportFolder().then(folder => { if (active) setBaseFolder(folder); })
      .catch(error => { if (active) setStatus(String(error)); });
    return () => { active = false; };
  }, [folderOpen]);
  if (!files.length) return null;
  const save = async (file?: GeneratedFile) => {
    setBusy(true);
    try {
      validateFiles(files);
      setStatus(await (file ? saveGeneratedFile(file) : saveDownload('generated-code.zip', await generatedFilesZip(files))));
    } catch (error) { setStatus(`저장 실패: ${error instanceof Error ? error.message : String(error)}`); }
    finally { setBusy(false); }
  };
  return <div className="message__markdown-file generated-files" role="group" aria-label="생성한 코드·파일">
    <button type="button" className="btn btn--ghost" onClick={() => openCodeWorkspace({ files, target: 'chat' })}>모든 파일 열기 ({files.length})</button>
    <FileDownloadButton filename="generated-code.zip" label={`코드·파일 ZIP 다운로드 (${files.length})`} bundle disabled={busy} onClick={() => void save()} />
    {Boolean(window.__TAURI_INTERNALS__) && <button type="button" className="btn btn--ghost" disabled={busy} aria-expanded={folderOpen} onClick={() => setFolderOpen(!folderOpen)}>Chat 새 폴더에 저장 ({files.length})</button>}
    {folderOpen && <div className="generated-files__folder" role="group" aria-label="새 폴더 저장 설정">
      <p>Chat 기본 저장 위치: {baseFolder?.path || 'Agent 작업 폴더와 별도로 다운로드·문서 등의 위치를 선택해 주세요.'}</p>
      <button type="button" className="btn btn--ghost" disabled={busy} onClick={async () => {
        setBusy(true);
        try { const folder = await selectChatExportFolder(); if (folder) setBaseFolder(folder); }
        catch (error) { setStatus(String(error)); }
        finally { setBusy(false); }
      }}>{baseFolder ? '기본 저장 위치 변경' : '기본 저장 위치 선택'}</button>
      <label>새 폴더 이름 <input value={folderName} disabled={busy} onChange={event => setFolderName(event.target.value)} placeholder="예: 잠재계층분석" /></label>
      <p>{baseFolder && folderName.trim() ? `${baseFolder.path} / Lemonade Chat / ${folderName.trim()}` : '선택한 기본 위치의 Lemonade Chat 폴더 안에 새 폴더를 만듭니다.'} · 아래 버튼을 누르면 폴더 생성과 파일 저장을 허용합니다. 같은 이름의 폴더가 있으면 덮어쓰지 않습니다.</p>
      <button type="button" className="btn btn--ghost" disabled={busy || !baseFolder || !folderName.trim()} onClick={async () => {
        if (!baseFolder) return;
        setBusy(true);
        try { setStatus(await saveChatFilesInNewFolder(baseFolder, folderName, files)); setFolderOpen(false); }
        catch (error) { setStatus(`저장 실패: ${error instanceof Error ? error.message : String(error)}`); }
        finally { setBusy(false); }
      }}>폴더 생성·저장 허용</button>
      <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => setFolderOpen(false)}>취소</button>
    </div>}
    {files.map((file, index) => <div key={index} className="generated-files__item">
      <details className="generated-files__preview" open={files.length === 1 ? true : undefined}>
        <summary>{file.name} · 내용 보기</summary>
        <WrappedPre tabIndex={0} aria-label={`${file.name} 미리보기`}>{file.content}</WrappedPre>
      </details>
      <button type="button" className="btn btn--ghost" onClick={() => openCodeWorkspace({ files: [file], target: 'chat' })}>{file.name} 열기</button>
      <FileDownloadButton filename={file.name} disabled={busy} onClick={() => void save(file)} />
      {codeTarget && <button type="button" className="btn btn--ghost" disabled={busy || disabled} onClick={() => setReplacement(file)}>선택 영역 대체 · {file.name}</button>}
    </div>)}
    {replacement && codeTarget && <div role="group" aria-label="코드 대체 확인">
      <p>{codeTarget.name}의 {codeTarget.startLine}~{codeTarget.endLine}줄을 다음 코드로 대체합니다. 적용 후 편집기에서 확인하고 저장하세요.</p>
      <WrappedPre style={{ maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{replacement.content}</WrappedPre>
      <button type="button" className="btn btn--ghost" disabled={busy || disabled} onClick={async () => {
        setBusy(true);
        try { await replaceCodeSelection(codeTarget, replacement.content); setReplacement(undefined); setStatus('선택 영역을 대체했습니다. 편집기에서 확인 후 Ctrl+S로 저장하세요.'); }
        catch (error) { setStatus(String(error)); }
        finally { setBusy(false); }
      }}>대체 적용</button>
      <button type="button" className="btn btn--ghost" onClick={() => setReplacement(undefined)}>대체 취소</button>
    </div>}
    <p role="status">{status}</p>
  </div>;
}
