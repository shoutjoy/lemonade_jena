import { downloadBlob } from '../../download';

export async function saveMarkdown(filename: string, content: string): Promise<'saved' | 'cancelled' | 'downloaded'> {
  if (window.__TAURI_INTERNALS__) {
    const { invoke } = await import('@tauri-apps/api/core');
    const saved = await invoke<boolean>('save_markdown', { filename, content });
    return saved ? 'saved' : 'cancelled';
  }
  downloadBlob(new Blob([content], { type: 'text/markdown;charset=utf-8' }), filename);
  return 'downloaded';
}
