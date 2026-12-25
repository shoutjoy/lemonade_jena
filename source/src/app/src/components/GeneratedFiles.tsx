import React, { useState } from 'react';
import FileDownloadButton from './FileDownloadButton';
import { openCodeWorkspace } from '../features/chatHistory/codeWorkspace';
import { saveFilesToProject } from '../features/chatHistory/projectWorkspace';
import { filesZip, saveDownload, saveGeneratedFile, validateFiles, type GeneratedFile } from '../features/chatHistory/generatedFiles';

export default function GeneratedFiles({ files }: { files: GeneratedFile[] }) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  if (!files.length) return null;
  const save = async (file?: GeneratedFile, toFolder = false) => {
    setBusy(true);
    try {
      validateFiles(files);
      setStatus(await (toFolder ? saveFilesToProject(file ? [file] : files) : file ? saveGeneratedFile(file) : saveDownload('generated-code.zip', filesZip(files))));
    } catch (error) { setStatus(`저장 실패: ${error instanceof Error ? error.message : String(error)}`); }
    finally { setBusy(false); }
  };
  return <div className="message__markdown-file generated-files" role="group" aria-label="다운로드 파일">
    <FileDownloadButton filename="generated-code.zip" label={`코드·파일 ZIP 다운로드 (${files.length})`} bundle disabled={busy} onClick={() => void save()} />
    <button type="button" className="btn btn--ghost" onClick={() => openCodeWorkspace({ files })}>모든 파일 열기 ({files.length})</button>
    {Boolean(window.__TAURI_INTERNALS__) && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void save(undefined, true)}>프로젝트 폴더에 저장 ({files.length})</button>}
    {files.map((file, index) => <div key={index} className="generated-files__item"><FileDownloadButton filename={file.name} disabled={busy} onClick={() => void save(file)} /><button type="button" className="btn btn--ghost" onClick={() => openCodeWorkspace({ files: [file] })}>{file.name} 열기</button></div>)}
    <p role="status">{status}</p>
  </div>;
}
