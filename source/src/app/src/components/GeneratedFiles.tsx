import React, { useState } from 'react';
import { replaceCodeSelection, type CodeSelection } from '../features/chatHistory/codeSelection';
import FileDownloadButton from './FileDownloadButton';
import { openCodeWorkspace } from '../features/chatHistory/codeWorkspace';
import { saveFilesToProject } from '../features/chatHistory/projectWorkspace';
import { generatedFilesZip, saveDownload, saveGeneratedFile, validateFiles, type GeneratedFile } from '../features/chatHistory/generatedFiles';

export default function GeneratedFiles({ files, codeTarget, disabled }: { files: GeneratedFile[]; codeTarget?: CodeSelection; disabled?: boolean }) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [replacement, setReplacement] = useState<GeneratedFile>();
  if (!files.length) return null;
  const save = async (file?: GeneratedFile, toFolder = false) => {
    setBusy(true);
    try {
      validateFiles(files);
      setStatus(await (toFolder ? saveFilesToProject(file ? [file] : files) : file ? saveGeneratedFile(file) : saveDownload('generated-code.zip', await generatedFilesZip(files))));
    } catch (error) { setStatus(`저장 실패: ${error instanceof Error ? error.message : String(error)}`); }
    finally { setBusy(false); }
  };
  return <div className="message__markdown-file generated-files" role="group" aria-label="다운로드 파일">
    <FileDownloadButton filename="generated-code.zip" label={`코드·파일 ZIP 다운로드 (${files.length})`} bundle disabled={busy} onClick={() => void save()} />
    <button type="button" className="btn btn--ghost" onClick={() => openCodeWorkspace({ files })}>모든 파일 열기 ({files.length})</button>
    {Boolean(window.__TAURI_INTERNALS__) && <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void save(undefined, true)}>프로젝트 폴더에 저장 ({files.length})</button>}
    {files.map((file, index) => <div key={index} className="generated-files__item"><FileDownloadButton filename={file.name} disabled={busy} onClick={() => void save(file)} /><button type="button" className="btn btn--ghost" onClick={() => openCodeWorkspace({ files: [file] })}>{file.name} 열기</button>{codeTarget && <button type="button" className="btn btn--ghost" disabled={busy || disabled} onClick={() => setReplacement(file)}>선택 영역 대체 · {file.name}</button>}</div>)}
    {replacement && codeTarget && <div role="group" aria-label="코드 대체 확인">
      <p>{codeTarget.name}의 {codeTarget.startLine}~{codeTarget.endLine}줄을 다음 코드로 대체합니다. 적용 후 편집기에서 확인하고 저장하세요.</p>
      <pre style={{ maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{replacement.content}</pre>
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
