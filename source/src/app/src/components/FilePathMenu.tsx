import React, { useEffect, useRef } from 'react';
import { copyTextToClipboard } from '../clipboard';

export function projectLocation(root: string, name = '') {
  const separator = root.includes('\\') ? '\\' : '/';
  return name ? root.replace(/[\\/]+$/, '') + separator + name.replace(/[\\/]/g, separator) : root;
}

export interface FilePathTarget { path: string; relative: boolean; x: number; y: number; element: HTMLElement }

export default function FilePathMenu({ target, onClose, onStatus }: { target: FilePathTarget; onClose: () => void; onStatus: (status: string) => void }) {
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true });
    const dismiss = (event: PointerEvent) => { if (!menuRef.current?.contains(event.target as Node)) onClose(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose(); target.element.focus({ preventScroll: true }); } };
    const scroll = (event: Event) => { if (!menuRef.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    document.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('blur', onClose);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
      document.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [target, onClose]);
  return <div ref={menuRef} role="menu" aria-label="파일 경로 메뉴" className="code-workspace__path-menu" style={{ left: Math.max(0, Math.min(target.x, window.innerWidth - 240)), top: Math.max(0, Math.min(target.y, window.innerHeight - 100)) }}>
    <button type="button" role="menuitem" title={target.path} onClick={() => {
      void copyTextToClipboard(target.path).then(() => onStatus(`경로를 복사했습니다: ${target.path}`)).catch(error => onStatus(`경로 복사 실패: ${String(error)}`));
      onClose(); target.element.focus({ preventScroll: true });
    }}>{target.relative ? '상대 경로 복사' : '파일 위치 경로 복사'}</button>
  </div>;
}
