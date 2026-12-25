import React, { useState } from 'react';
import { filesZip, saveDownload, saveGeneratedFile, validateFiles, type GeneratedFile } from '../features/chatHistory/generatedFiles';

export default function GeneratedFiles({ files }: { files: GeneratedFile[] }) {
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  if (!files.length) return null;
  const save = async (file?: GeneratedFile) => {
    setBusy(true);
    try {
      validateFiles(files);
      setStatus(await (file ? saveGeneratedFile(file) : saveDownload('generated-code.zip', filesZip(files))));
    } catch (error) { setStatus(`저장 실패: ${error instanceof Error ? error.message : String(error)}`); }
    finally { setBusy(false); }
  };
  return <div className="message__markdown-file" role="group" aria-label="다운로드 파일">
    <button type="button" className="btn btn--ghost" disabled={busy} onClick={() => void save()}>코드·파일 ZIP 다운로드 ({files.length})</button>
    {files.map((file, index) => <button key={index} type="button" className="btn btn--ghost" disabled={busy} onClick={() => void save(file)}>{file.name} 다운로드</button>)}
    <p role="status">{status}</p>
  </div>;
}
