import React, { useEffect, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import './AgentTerminal.css';

export type TerminalTab = { id: string; projectId?: string; label: string };
type Output = { kind: 'data'; bytes: number[] } | { kind: 'exit' } | { kind: 'error'; message: string };

export default function AgentTerminal({ tab, visible, onClose }: { tab: TerminalTab; visible: boolean; onClose: () => void }) {
  const container = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | undefined>(undefined);
  const fit = useRef<FitAddon | undefined>(undefined);
  const [path, setPath] = useState(tab.label);
  const [status, setStatus] = useState('연결 중…');
  useEffect(() => {
    if (!container.current) return;
    let disposed = false;
    let connected = false;
    let ended = false;
    const term = new Terminal({ cursorBlink: true, fontSize: 13, fontFamily: 'Consolas, "Courier New", monospace', scrollback: 5000, theme: { background: '#111820', foreground: '#e5edf5' } });
    const addon = new FitAddon();
    terminal.current = term;
    fit.current = addon;
    term.loadAddon(addon);
    term.open(container.current);
    addon.fit();
    const fail = (error: unknown) => { if (!disposed) setStatus(String(error)); };
    const output = new Channel<Output>(message => {
      if (disposed) return;
      if (message.kind === 'data') term.write(new Uint8Array(message.bytes));
      else if (message.kind === 'error') fail(message.message);
      else { ended = true; connected = false; setStatus('종료됨 · 새 터미널로 다시 열 수 있습니다.'); }
    });
    let pending = Promise.resolve();
    const input = term.onData(data => {
      if (connected) pending = pending.then(() => invoke<void>('write_terminal', { id: tab.id, data })).catch(fail);
    });
    const resize = term.onResize(({ cols, rows }) => {
      if (connected) void invoke('resize_terminal', { id: tab.id, cols, rows }).catch(fail);
    });
    const observer = new ResizeObserver(() => {
      if (container.current?.clientWidth && container.current?.clientHeight) addon.fit();
    });
    observer.observe(container.current);
    void invoke<string>('open_terminal', { id: tab.id, projectId: tab.projectId ?? null, cols: term.cols, rows: term.rows, output }).then(cwd => {
      if (disposed) { void invoke('close_terminal', { id: tab.id }).catch(() => undefined); return; }
      connected = !ended;
      setPath(cwd);
      if (!ended) setStatus('');
      addon.fit();
      if (connected) void invoke('resize_terminal', { id: tab.id, cols: term.cols, rows: term.rows }).catch(fail);
      if (container.current?.clientWidth) term.focus();
    }).catch(fail);
    return () => {
      disposed = true;
      observer.disconnect(); input.dispose(); resize.dispose(); term.dispose();
      terminal.current = undefined; fit.current = undefined;
      void invoke('close_terminal', { id: tab.id }).catch(() => undefined);
    };
  }, [tab.id]);
  useEffect(() => {
    if (!visible) return;
    const frame = requestAnimationFrame(() => { fit.current?.fit(); terminal.current?.focus(); });
    return () => cancelAnimationFrame(frame);
  }, [visible]);
  return <section className="agent-terminal__session" hidden={!visible} aria-label={`터미널 ${tab.label}`} onKeyDown={event => event.stopPropagation()}>
    <div className="agent-terminal__info"><span title={path}>{path}</span><button type="button" className="btn btn--ghost" onClick={() => terminal.current?.clear()}>화면 지우기</button><button type="button" className="btn btn--ghost" onClick={onClose}>터미널 종료</button></div>
    {status && <p role="status" className="agent-terminal__status">{status}</p>}
    <div ref={container} className="agent-terminal__screen" aria-label="터미널 입력 및 출력" />
  </section>;
}
