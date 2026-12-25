import React, { useState } from 'react';
import FileDownloadButton from './FileDownloadButton';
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
    {Boolean(window.__TAURI_INTERNALS__) && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void save(undefined, true)}>프로젝트 폴더에 저장 ({files.length})</button>}
    {files.map((file, index) => <FileDownloadButton key={index} filename={file.name} disabled={busy} onClick={() => void save(file)} />)}
    <p role="status">{status}</p>
  </div>;
}
