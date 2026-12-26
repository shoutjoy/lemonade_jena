import { invoke } from '@tauri-apps/api/core';

export interface ExternalTarget { id: string; title: string; x: number; y: number }
export interface OutputSession { update(content: string): Promise<void>; finish?(content: string): Promise<void>; end(): void }

export function captureExternalTarget(): Promise<ExternalTarget> {
  if (!window.__TAURI_INTERNALS__) return Promise.reject(new Error('외부 입력은 Windows 데스크톱 앱에서 사용하세요.'));
  return invoke('capture_external_output');
}

export async function beginExternalOutput(target: ExternalTarget, mode: 'stream' | 'complete'): Promise<OutputSession> {
  const id = await invoke<string>('begin_external_output', { targetId: target.id });
  let ended = false;
  let failed = false;
  let latest = '';
  let sent = '';
  let running: Promise<void> | undefined;
  const write = (content: string): Promise<void> => {
    if (ended || failed) return Promise.reject(new Error('외부 입력이 중단되었습니다.'));
    latest = content;
    if (!running) running = (async () => {
      try {
        while (!ended && latest !== sent) {
          const snapshot = latest;
          await invoke('write_external_output', { id, content: snapshot });
          sent = snapshot;
        }
      } catch (error) { failed = true; throw error; }
      finally { running = undefined; }
    })();
    return running;
  };
  return {
    update: content => mode === 'stream' ? write(content) : Promise.resolve(),
    finish: write,
    end: () => {
      if (ended) return;
      ended = true;
      // Release only after the in-flight native call finishes, including on failure.
      void (running || Promise.resolve()).catch(() => {}).then(() => invoke('end_external_output', { id })).catch(console.warn);
    },
  };
}

export async function sendExternalAnswer(target: ExternalTarget, content: string): Promise<void> {
  const session = await beginExternalOutput(target, 'complete');
  try { await session.finish!(content); } finally { session.end(); }
}
