import { invoke } from '@tauri-apps/api/core';
import type { BridgeFormat } from './bridgeFormatting';

export interface BridgeTarget { id: string; kind: string; title: string; supported: boolean; reason: string; rich: boolean }
export interface BridgeBinding { id: string; kind: string; title: string; anchor: string; rich: boolean; connected: boolean; activeSession?: string | null; background?: boolean; filePath?: string; backupPath?: string; documentSaved?: boolean }
export interface BridgeProgress { id: string; bindingId: string; seq: number; state: string; characters: number; error?: string; warning?: string; documentSaved?: boolean; appendWrites?: number; replacementWrites?: number; writtenCharacters?: number; transport?: string; clipboardUsed?: boolean }
export interface BridgeStatus { version: number; bindings: BridgeBinding[]; sessions: BridgeProgress[]; hwpInstalled: boolean; wordInstalled: boolean; interrupted: number }
export interface OutputSession { update(content: string): Promise<void>; finish?(content: string): Promise<void>; end(): void; readonly warning?: string; readonly documentSaved?: boolean }
export const BRIDGE_CHANGED = 'lemonade:document-bridge-changed';
const streams = new Map<string, BridgeStream>();

export async function bridgeRequest<T>(request: Record<string, unknown>): Promise<T> {
  if (!window.__TAURI_INTERNALS__) throw new Error('문서 브릿지는 Windows 데스크톱 앱에서 사용하세요.');
  const response = await invoke<{ ok: boolean; result: T; error?: string; code?: string }>('document_bridge_request', { request });
  if (!response.ok) throw new Error(response.error || '문서 브릿지 요청을 완료하지 못했습니다.');
  return response.result;
}
export const bridgeStatus = () => bridgeRequest<BridgeStatus>({ action: 'status' });
export const discoverBridgeTargets = (kind: string) => bridgeRequest<{ targets: BridgeTarget[]; errors: { kind: string; error: string }[] }>({ action: 'discover', kind });
export const bindBridgeTarget = (target: BridgeTarget) => bridgeRequest<BridgeBinding>({ action: 'bind', targetId: target.id, kind: target.kind });
export async function selectBridgeTxt(): Promise<BridgeBinding | null> {
  const response = await invoke<{ ok: boolean; result: BridgeBinding; error?: string; warning?: string; documentSaved?: boolean; appendWrites?: number; replacementWrites?: number; writtenCharacters?: number; transport?: string; clipboardUsed?: boolean } | null>('document_bridge_select_txt');
  if (!response) return null;
  if (!response.ok) throw new Error(response.error || 'TXT 파일에 연결할 수 없습니다.');
  return response.result;
}
export async function selectBridgeFile(): Promise<BridgeBinding | null> {
  const response = await invoke<{ ok: boolean; result: BridgeBinding; error?: string } | null>('document_bridge_select_file');
  if (!response) return null;
  if (!response.ok) throw new Error(response.error || '문서 파일을 불러오지 못했습니다.');
  return response.result;
}
export const openBridgeExtension = () => invoke('document_bridge_open_extension');
export const unbindBridge = (bindingId: string) => bridgeRequest({ action: 'unbind', bindingId });
export function loadBridgeBinding(): BridgeBinding | undefined {
  try { return JSON.parse(localStorage.getItem('lemonade:document_bridge_binding') || 'null') || undefined; } catch { return undefined; }
}
export function saveBridgeBinding(binding?: BridgeBinding): void {
  try { if (binding) localStorage.setItem('lemonade:document_bridge_binding', JSON.stringify(binding)); else localStorage.removeItem('lemonade:document_bridge_binding'); } catch { }
}
function notify(): void { window.dispatchEvent(new Event(BRIDGE_CHANGED)); }

class BridgeStream implements OutputSession {
  latest = ''; sent = ''; sentText = ''; seq = 0; paused = false; ended = false; completed = false;
  progress: BridgeProgress;
  private running?: Promise<void>;
  private scheduled?: number;
  private pending?: { promise: Promise<void>; resolve(): void; reject(error: unknown): void };
  private finishing = false;
  private failure?: unknown;
  constructor(readonly binding: BridgeBinding, readonly mode: 'stream' | 'complete', readonly format: BridgeFormat, progress: BridgeProgress) { this.progress = progress; }
  get warning(): string { return this.progress.warning || ''; }
  get documentSaved(): boolean { return !!this.progress.documentSaved; }
  private streamText(content: string): string | undefined {
    // Stream the actual model text unchanged. Rendering partial Markdown rewrites earlier text on every token.
    return this.mode === 'stream' && this.format === 'rich' && ['hwp', 'word', 'web'].includes(this.binding.kind) ? content.replace(/\r\n?/g, '\n') : undefined;
  }
  private waiting(): Promise<void> {
    if (!this.pending) {
      let resolve!: () => void, reject!: (error: unknown) => void;
      const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
      this.pending = { promise, resolve, reject };
    }
    return this.pending.promise;
  }
  update(content: string): Promise<void> {
    if (this.ended || this.completed || this.failure) return Promise.reject(this.failure || new Error('브릿지 전송이 종료되었습니다.'));
    this.latest = content;
    if (this.mode === 'complete') return Promise.resolve();
    const promise = this.waiting(); this.schedule(); return promise;
  }
  private schedule(immediate = false): void {
    if (this.paused || this.running || this.ended || this.failure) return;
    if (this.scheduled !== undefined) { if (!immediate) return; window.clearTimeout(this.scheduled); }
    this.scheduled = window.setTimeout(() => { this.scheduled = undefined; this.start(); }, immediate ? 0 : 200);
  }
  private start(): void {
    if (this.running || this.paused || this.ended || this.failure) return;
    this.running = this.drain().catch(error => {
      this.failure = error; this.progress = { ...this.progress, state: 'error', error: String(error) };
      this.pending?.reject(error); this.pending = undefined;
    }).finally(() => { this.running = undefined; if (!this.paused && !this.ended && !this.failure && (this.latest !== this.sent || (this.finishing && !this.completed))) this.schedule(true); notify(); });
  }
  private async drain(): Promise<void> {
    const { bridgeFormatting } = await import('./bridgeFormatting');
    while (!this.paused && !this.ended && this.latest !== this.sent) {
      const content = this.latest; const payload = bridgeFormatting(content, this.format);
      payload.text = this.streamText(content) ?? payload.text;
      this.progress = await bridgeRequest<BridgeProgress>({ action: 'update', sessionId: this.progress.id, seq: this.seq + 1, content, text: payload.text });
      this.seq = this.progress.seq; this.sent = content; this.sentText = payload.text; notify();
    }
    if (this.paused || this.ended) return;
    if (this.finishing) {
      const payload = bridgeFormatting(this.sent, this.format);
      payload.text = this.sentText;
      this.progress = await bridgeRequest<BridgeProgress>({ action: 'finish', sessionId: this.progress.id, seq: this.seq, content: this.sent, ...payload });
      this.completed = true; streams.delete(this.progress.id);
    }
    this.pending?.resolve(); this.pending = undefined;
  }
  async finish(content: string): Promise<void> {
    if (this.ended || this.completed || this.failure) throw this.failure || new Error('브릿지 전송이 중지되었습니다.');
    this.latest = content; this.finishing = true;
    const promise = this.waiting(); this.schedule(true); return promise;
  }
  async pause(): Promise<void> {
    this.paused = true;
    if (this.scheduled !== undefined) { window.clearTimeout(this.scheduled); this.scheduled = undefined; }
    await this.running;
    if (!this.completed && !this.ended) this.progress = await bridgeRequest<BridgeProgress>({ action: 'pause', sessionId: this.progress.id });
    notify();
  }
  async resume(): Promise<void> {
    this.progress = await bridgeRequest<BridgeProgress>({ action: 'resume', sessionId: this.progress.id });
    this.paused = false; this.schedule(true); notify();
  }
  async cancel(): Promise<void> {
    this.ended = true;
    if (this.scheduled !== undefined) window.clearTimeout(this.scheduled);
    this.pending?.reject(new Error('외부 전송을 중지했습니다. 내부 답변은 유지됩니다.')); this.pending = undefined;
    await this.running;
    try { if (!this.completed) this.progress = await bridgeRequest<BridgeProgress>({ action: 'cancel', sessionId: this.progress.id }); }
    finally { streams.delete(this.progress.id); notify(); }
  }
  end(): void { if (!this.completed && !this.ended) void this.cancel().catch(console.warn); }
}

export async function beginExternalOutput(binding: BridgeBinding, mode: 'stream' | 'complete', format: BridgeFormat = 'rich'): Promise<OutputSession> {
  const progress = await bridgeRequest<BridgeProgress>({ action: 'begin', bindingId: binding.id, mode: format });
  const stream = new BridgeStream(binding, mode, format, progress); streams.set(progress.id, stream); notify(); return stream;
}
export async function sendExternalAnswer(binding: BridgeBinding, content: string, format: BridgeFormat = 'rich'): Promise<{ warning: string; documentSaved: boolean }> {
  const stream = await beginExternalOutput(binding, 'complete', format);
  try { await stream.finish!(content); return { warning: stream.warning || "", documentSaved: !!stream.documentSaved }; } finally { stream.end(); }
}
export async function controlBridgeSession(session: BridgeProgress, action: 'pause' | 'resume' | 'cancel'): Promise<void> {
  const stream = streams.get(session.id);
  if (stream) { await stream[action](); return; }
  await bridgeRequest({ action, sessionId: session.id }); notify();
}

/** Disable all external sessions owned by this app, including a session restored after reload. */
export async function stopExternalOutputs(): Promise<void> {
  const local = [...streams.values()];
  const ids = new Set(local.map(stream => stream.progress.id));
  await Promise.all(local.map(stream => stream.cancel()));
  const state = await bridgeStatus();
  await Promise.all(state.sessions.filter(session => !ids.has(session.id)).map(session => bridgeRequest({ action: 'cancel', sessionId: session.id })));
}
