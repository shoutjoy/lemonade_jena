import MarkdownIt from 'markdown-it';
import { downloadBlob } from '../../download';

export interface GeneratedFile { name: string; content: string }
const encoder = new TextEncoder();
const MAX_BYTES = 5 * 1024 * 1024;

export function validateFiles(value: unknown): GeneratedFile[] {
  if (!Array.isArray(value) || !value.length || value.length > 100) throw new Error('파일은 1~100개까지 만들 수 있습니다.');
  const names = new Set<string>();
  let size = 0;
  return value.map(file => {
    if (!file || typeof file.name !== 'string' || typeof file.content !== 'string') throw new Error('파일 이름과 내용이 필요합니다.');
    const name = file.name.normalize('NFC');
    if (name.length > 180 || name.split('/').some((part: string) => !part || part === '.' || part === '..'
      || /[<>:"\\|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part)
      || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(part))) throw new Error('안전한 상대 파일 이름을 사용해 주세요.');
    if (names.has(name.toLowerCase())) throw new Error('파일 이름이 중복됩니다.');
    names.add(name.toLowerCase());
    size += encoder.encode(file.content).length;
    if (size > MAX_BYTES) throw new Error('파일 전체 크기는 5MB까지 지원합니다.');
    return { name, content: file.content };
  });
}

const extensions: Record<string, string> = { python: 'py', javascript: 'js', typescript: 'ts', markdown: 'md', shell: 'sh', bash: 'sh', powershell: 'ps1', csharp: 'cs', cpp: 'cpp', html: 'html', css: 'css', json: 'json', yaml: 'yaml', yml: 'yml', sql: 'sql', rust: 'rs', java: 'java', go: 'go', text: 'txt', txt: 'txt', py: 'py', js: 'js', ts: 'ts', tsx: 'tsx', jsx: 'jsx', md: 'md' };

export function codeFiles(content: string): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  for (const token of new MarkdownIt().parse(content, {})) {
    if (token.type !== 'fence' || !token.content || token.info.trim() === 'options') continue;
    const info = token.info.trim();
    const language = info.split(/\s+/)[0].toLowerCase();
    const explicit = info.match(/(?:filename|file|title)=["']?([^\s"']+)/i)?.[1]
      || info.split(/\s+/).find(part => /\.[a-z0-9]+$/i.test(part));
    let name = explicit || `file-${files.length + 1}.${extensions[language] || 'txt'}`;
    try { validateFiles([{ name, content: token.content }]); } catch { name = `file-${files.length + 1}.${extensions[language] || 'txt'}`; }
    files.push({ name, content: token.content });
  }
  return uniqueFiles(files);
}

export function uniqueFiles(files: GeneratedFile[]): GeneratedFile[] {
  const names = new Set<string>();
  return files.map(file => {
    let name = file.name;
    let suffix = 2;
    while (names.has(name.toLowerCase())) {
      const dot = file.name.lastIndexOf('.');
      const index = dot > file.name.lastIndexOf('/') ? dot : file.name.length;
      name = `${file.name.slice(0, index)}-${suffix++}${file.name.slice(index)}`;
    }
    names.add(name.toLowerCase());
    return { ...file, name };
  });
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function filesZip(input: GeneratedFile[]): Uint8Array {
  const files = validateFiles(uniqueFiles(input));
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  let centralSize = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = encoder.encode(file.content);
    const crc = crc32(data);
    const header = new Uint8Array(30 + name.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x800, true);
    view.setUint16(12, 33, true);
    view.setUint32(14, crc, true); view.setUint32(18, data.length, true); view.setUint32(22, data.length, true);
    view.setUint16(26, name.length, true); header.set(name, 30);
    const directory = new Uint8Array(46 + name.length);
    const dv = new DataView(directory.buffer);
    dv.setUint32(0, 0x02014b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 20, true); dv.setUint16(8, 0x800, true);
    dv.setUint16(14, 33, true);
    dv.setUint32(16, crc, true); dv.setUint32(20, data.length, true); dv.setUint32(24, data.length, true);
    dv.setUint16(28, name.length, true); dv.setUint32(42, offset, true); directory.set(name, 46);
    local.push(header, data); central.push(directory); offset += header.length + data.length; centralSize += directory.length;
  }
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
  const result = new Uint8Array(offset + centralSize + end.length);
  let cursor = 0;
  for (const chunk of [...local, ...central, end]) { result.set(chunk, cursor); cursor += chunk.length; }
  return result;
}

export async function saveDownload(filename: string, bytes: Uint8Array): Promise<string> {
  const safeName = validateFiles([{ name: filename, content: '' }])[0].name.split('/').pop()!;
  if (window.__TAURI_INTERNALS__) {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<boolean>('save_download', { filename: safeName, bytes: Array.from(bytes) }) ? '파일을 저장했습니다.' : '저장을 취소했습니다.';
  }
  downloadBlob(new Blob([new Uint8Array(bytes)]), safeName);
  return '다운로드를 시작했습니다.';
}

export function saveGeneratedFile(file: GeneratedFile): Promise<string> {
  const validated = validateFiles([file])[0];
  return saveDownload(validated.name, encoder.encode(validated.content));
}
