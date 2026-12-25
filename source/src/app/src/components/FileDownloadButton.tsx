import React from 'react';
import { Icon, type IconName } from './Icon';
import './FileDownloadButton.css';

function appearance(name: string): { kind: string; icon: IconName; badge: string } {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const badge = /^[a-z0-9]{1,7}$/i.test(ext) ? ext.toUpperCase() : 'FILE';
  if (['zip', '7z', 'rar', 'gz', 'tar'].includes(ext)) return { kind: 'archive', icon: 'box', badge };
  if (ext === 'py') return { kind: 'python', icon: 'code', badge };
  if (['sh', 'bash', 'ps1', 'bat', 'cmd'].includes(ext)) return { kind: 'shell', icon: 'terminal-square', badge };
  if (['md', 'mdx', 'markdown'].includes(ext)) return { kind: 'markdown', icon: 'book-open', badge: 'MD' };
  if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) return { kind: 'javascript', icon: 'code', badge };
  if (['ts', 'tsx'].includes(ext)) return { kind: 'typescript', icon: 'code', badge };
  if (['html', 'css', 'scss', 'svg'].includes(ext)) return { kind: 'web', icon: 'code', badge };
  if (['json', 'yaml', 'yml', 'toml', 'csv', 'xml', 'sql'].includes(ext)) return { kind: 'data', icon: 'layers', badge };
  if (['pdf', 'doc', 'docx', 'txt'].includes(ext)) return { kind: 'document', icon: 'file', badge };
  return { kind: 'other', icon: 'file', badge };
}

export default function FileDownloadButton({ filename, label, disabled, onClick, bundle = false }: {
  filename: string; label?: string; disabled?: boolean; onClick: () => void; bundle?: boolean;
}) {
  const style = appearance(filename);
  const text = label || `${filename} 다운로드`;
  return <button type="button" className={`file-download${bundle ? ' file-download--bundle' : ''}`} data-file-kind={style.kind} disabled={disabled} onClick={onClick} title={text}>
    <span className="file-download__badge" aria-hidden="true"><Icon name={style.icon} size={19} /><span>{style.badge}</span></span>
    <span className="file-download__label">{text}</span>
    <span className="file-download__arrow" aria-hidden="true"><Icon name="download" size={16} /></span>
  </button>;
}
