import React, { useSyncExternalStore } from 'react';
import './WordWrap.css';

const key = 'lemonade:word-wrap';
const listeners = new Set<() => void>();
let enabled = true;
try { enabled = localStorage.getItem(key) !== 'off'; } catch { /* Storage can be unavailable. */ }
function update(value: boolean) {
  enabled = value;
  listeners.forEach(listener => listener());
}
window.addEventListener('storage', event => { if (event.key === key || event.key === null) update(event.newValue !== 'off'); });
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function useWordWrap(): [boolean, () => void] {
  const value = useSyncExternalStore(subscribe, () => enabled);
  return [value, () => {
    const next = !enabled;
    try { localStorage.setItem(key, next ? 'on' : 'off'); } catch { /* Keep the session preference. */ }
    update(next);
  }];
}
export function WrapButton() {
  const [wrap, toggle] = useWordWrap();
  return <button type="button" className="btn btn--ghost word-wrap-button" aria-label="자동 줄바꿈 (Wrap)" aria-pressed={wrap} title="내용을 바꾸지 않고 화면 너비에 맞춰 자동 줄바꿈합니다." onMouseDown={event => event.preventDefault()} onClick={toggle}>Wrap: {wrap ? '켜짐' : '꺼짐'}</button>;
}
export function WrappedPre({ style, ...props }: React.HTMLAttributes<HTMLPreElement>) {
  const [wrap] = useWordWrap();
  return <div className="word-wrap-view"><WrapButton /><pre {...props} style={{ ...style, whiteSpace: wrap ? 'pre-wrap' : 'pre', overflowWrap: wrap ? 'anywhere' : 'normal', wordBreak: 'normal' }} /></div>;
}
export function WrappedTextarea({ style, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const [wrap] = useWordWrap();
  return <div className="word-wrap-view"><WrapButton /><textarea {...props} wrap={wrap ? 'soft' : 'off'} style={{ ...style, whiteSpace: wrap ? 'pre-wrap' : 'pre', overflowWrap: wrap ? 'anywhere' : 'normal', wordBreak: 'normal' }} /></div>;
}
