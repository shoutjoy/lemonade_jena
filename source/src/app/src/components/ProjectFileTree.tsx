import { projectLocation } from './FilePathMenu';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { listProjectDirectory, PROJECT_FILES_CHANGED, type Project, type ProjectDirectoryEntry } from '../features/chatHistory/projectWorkspace';

interface ListingProps {
  project: Project;
  directory: string;
  active?: string;
  disabled: boolean;
  visible: boolean;
  collapse: number;
  revealPaths?: string[];
  onOpen: (path: string) => void;
  onError: (message: string) => void;
}

function DirectoryListing(props: ListingProps) {
  const { project, directory, visible, active, disabled, collapse, onOpen, onError } = props;
  const [entries, setEntries] = useState<ProjectDirectoryEntry[]>([]);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const loaded = useRef(0);
  const running = useRef(false);
  const generation = useRef(0);
  const refresh = useCallback(async (more = false) => {
    if (running.current) return;
    const version = generation.current;
    running.current = true; setLoading(true);
    try {
      let offset = more ? loaded.current : 0;
      const target = more ? offset + 200 : Math.max(loaded.current, 200);
      const fetched: ProjectDirectoryEntry[] = [];
      let next: number | null = offset;
      let count = 0;
      do {
        const page = await listProjectDirectory(project, directory, offset);
        if (version !== generation.current) return;
        fetched.push(...page.entries); count = page.total; next = page.nextOffset;
        if (next === null || next <= offset) break;
        offset = next;
      } while (fetched.length + (more ? loaded.current : 0) < target);
      if (version !== generation.current) return;
      setEntries(current => {
        const merged = more ? [...new Map([...current, ...fetched].map(entry => [entry.path, entry])).values()] : fetched;
        loaded.current = merged.length;
        return JSON.stringify(current) === JSON.stringify(merged) ? current : merged;
      });
      setTotal(count); setNextOffset(next); setError('');
    } catch (e) { if (version === generation.current) setError(String(e)); }
    finally { if (version === generation.current) { running.current = false; setLoading(false); } }
  }, [project.id, directory]);
  useEffect(() => {
    if (!visible) return;
    const update = () => { if (!document.hidden) void refresh(); };
    update();
    const timer = window.setInterval(update, 3000);
    window.addEventListener(PROJECT_FILES_CHANGED, update);
    window.addEventListener('focus', update);
    return () => { generation.current++; running.current = false; window.clearInterval(timer); window.removeEventListener(PROJECT_FILES_CHANGED, update); window.removeEventListener('focus', update); };
  }, [refresh, visible]);
  return <div className="project-directory-listing" data-directory={directory} aria-busy={loading}>
    {directory === '' && <div className="project-directory-meta"><span>현재 폴더 {total.toLocaleString()}개 항목 · 숨김 항목 포함</span><button type="button" className="btn btn--ghost" disabled={loading} onClick={() => void refresh()}>파일 목록 새로고침</button></div>}
    {[...entries].sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name, undefined, { numeric: true })).map(entry => entry.kind === 'directory' && !entry.blockedReason
      ? <DirectoryFolder key={entry.path} {...props} entry={entry} />
      : <button key={entry.path} type="button" className={`code-workspace__file${entry.path === active ? ' is-active' : ''}${entry.blockedReason ? ' is-blocked' : ''}`} data-copy-path={projectLocation(project.path, entry.path)} aria-current={entry.path === active ? 'true' : undefined} title={entry.blockedReason ? `${entry.path} — ${entry.blockedReason}` : entry.path} disabled={disabled} onClick={() => entry.blockedReason ? onError(entry.blockedReason) : onOpen(entry.path)}><span aria-hidden="true">{entry.blockedReason ? '잠금' : entry.kind === 'link' ? '링크' : entry.name.split('.').pop()?.slice(0, 8).toUpperCase()}</span>{entry.name}</button>)}
    {error && <div className="project-directory-error" role="status">{error}<button type="button" className="btn btn--ghost" onClick={() => void refresh()}>다시 시도</button></div>}
    {!loading && !error && total === 0 && <p className="project-directory-empty">빈 폴더입니다.</p>}
    {nextOffset !== null && <button type="button" className="btn btn--ghost project-directory-more" disabled={loading} onClick={() => void refresh(true)}>더 보기 ({entries.length.toLocaleString()} / {total.toLocaleString()})</button>}
  </div>;
}

function DirectoryFolder({ entry, ...props }: ListingProps & { entry: ProjectDirectoryEntry }) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setExpanded(false), [props.collapse]);
  useEffect(() => { if (props.revealPaths?.some(path => path.startsWith(entry.path + '/'))) setExpanded(true); }, [props.revealPaths, entry.path]);
  return <details className="code-workspace__folder" open={expanded} onToggle={event => {
    if (event.target === event.currentTarget) setExpanded(event.currentTarget.open);
  }}><summary data-copy-path={projectLocation(props.project.path, entry.path)} title={entry.path}>{entry.name}</summary><div>{expanded && <DirectoryListing {...props} directory={entry.path} visible={props.visible && expanded} />}</div></details>;
}

export default function ProjectFileTree(props: Omit<ListingProps, 'directory' | 'collapse'>) {
  const [collapse, setCollapse] = useState(0);
  const [revealPaths, setRevealPaths] = useState<string[]>([]);
  useEffect(() => {
    const reveal = (event: Event) => {
      const detail = (event as CustomEvent<{ projectId: string; paths: string[] }>).detail;
      if (detail?.projectId !== props.project.id || !Array.isArray(detail.paths)) return;
      setRevealPaths(previous => [...new Set([...previous, ...detail.paths])].slice(-200));
      setExpanded(true);
    };
    window.addEventListener(PROJECT_FILES_CHANGED, reveal);
    return () => window.removeEventListener(PROJECT_FILES_CHANGED, reveal);
  }, [props.project.id]);
  const [expanded, setExpanded] = useState(true);
  const displayPath = props.project.path.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '');
  const rootName = displayPath.split(/[\\/]/).pop() || displayPath;
  return <>
    <button type="button" className="btn btn--ghost" onClick={() => { setRevealPaths([]); setCollapse(value => value + 1); }}>모든 폴더 접기</button>
    <nav aria-label="프로젝트 탐색기">
      <details className="code-workspace__folder code-workspace__root" open={expanded} onToggle={event => {
        if (event.target === event.currentTarget) setExpanded(event.currentTarget.open);
      }}>
        <summary data-copy-path={props.project.path} title={displayPath}><strong>{rootName}</strong><small>{displayPath}</small></summary>
        <div>{expanded && <DirectoryListing {...props} directory="" visible={props.visible && expanded} collapse={collapse} revealPaths={revealPaths} />}</div>
      </details>
    </nav>
  </>;
}
