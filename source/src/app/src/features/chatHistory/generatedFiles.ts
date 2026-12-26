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

const extensions: Record<string, string> = {
  r: 'R', rscript: 'R', s: 'R', python: 'py', python3: 'py', py: 'py',
  javascript: 'js', js: 'js', node: 'js', nodejs: 'js', typescript: 'ts', ts: 'ts', tsx: 'tsx', jsx: 'jsx',
  markdown: 'md', md: 'md', rmarkdown: 'Rmd', rmd: 'Rmd', shell: 'sh', sh: 'sh', bash: 'sh',
  powershell: 'ps1', ps1: 'ps1', csharp: 'cs', 'c#': 'cs', cpp: 'cpp', 'c++': 'cpp', c: 'c',
  html: 'html', htm: 'html', xml: 'xml', css: 'css', scss: 'scss', json: 'json', yaml: 'yaml', yml: 'yml',
  sql: 'sql', rust: 'rs', rs: 'rs', java: 'java', go: 'go', ruby: 'rb', php: 'php', swift: 'swift',
  kotlin: 'kt', toml: 'toml', csv: 'csv', tsv: 'tsv', text: 'txt', plaintext: 'txt', txt: 'txt',
  docx: 'docx', hwp: 'hwp', hwpx: 'hwpx',
};

function inferredExtension(content: string): string | undefined {
  if (/^\s*(?:<!doctype html|<html[\s>])/i.test(content)) return 'html';
  if (/^\s*(?:library\([\w."']+\)|require\([\w.]+\))|^[\w.]+\s*<-\s*/m.test(content)) return 'R';
  if (/^(?:from [\w.]+ import |import [\w.]+(?: as \w+)?\s*$|def \w+\([^\n]*\):|if __name__\s*==)/m.test(content)) return 'py';
  if (/^(?:(?:export )?(?:const|let|var) \w+\s*=|(?:export )?(?:async )?function \w+\()/m.test(content)) return 'js';
  return undefined;
}

export function codeFiles(content: string): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  for (const token of new MarkdownIt().parse(content, {})) {
    if (token.type !== 'fence' || !token.content || token.info.trim().toLowerCase() === 'options') continue;
    const info = token.info.trim();
    const language = info.split(/\s+/)[0].toLowerCase().replace(/^\{\.?([^},]+).*$/, '$1');
    const explicit = info.match(/(?:filename|file|title)=(?:"([^"\n]+)"|'([^'\n]+)'|([^\s]+))/i);
    let name = explicit ? explicit[1] || explicit[2] || explicit[3]
      : info.split(/\s+/).find(part => /\.[a-z0-9]+$/i.test(part));
    const extension = ((!language || ['text', 'plaintext', 'txt'].includes(language)) ? inferredExtension(token.content) : undefined) || extensions[language] || 'txt';
    if (name && (!/\.[^/.]+$/.test(name) || (/\.txt$/i.test(name) && extension !== 'txt'))) {
      name = name.replace(/\.txt$/i, '') + '.' + extension;
    }
    name ||= `file-${files.length + 1}.${extension}`;
    try { validateFiles([{ name, content: token.content }]); } catch { name = `file-${files.length + 1}.${extension}`; }
    files.push({ name, content: token.content });
  }
  return uniqueFiles(files);
}

export function downloadFiles(value: unknown): GeneratedFile[] {
  return uniqueFiles(validateFiles(value).map(file => {
    const extension = /\.txt$/i.test(file.name) || !/\.[^/.]+$/.test(file.name) ? inferredExtension(file.content) : undefined;
    const normalized = { ...file, name: extension ? file.name.replace(/\.txt$/i, '') + '.' + extension : file.name };
    checkGeneratedFormat(normalized.name);
    return normalized;
  }));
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
  return zipEntries(validateFiles(uniqueFiles(input)).map(file => ({ name: file.name, data: generatedFileBytes(file) })));
}

export async function generatedFilesZip(input: GeneratedFile[]): Promise<Uint8Array> {
  const entries: { name: string; data: Uint8Array }[] = [];
  for (const file of validateFiles(uniqueFiles(input))) entries.push({ name: file.name, data: await serializeGeneratedFile(file) });
  return zipEntries(entries);
}

function zipEntries(files: { name: string; data: Uint8Array }[]): Uint8Array {
  if (files.reduce((size, file) => size + file.data.length, 0) > MAX_BYTES) throw new Error('변환된 파일 전체 크기는 5MB까지 지원합니다.');
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  let centralSize = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = file.data;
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

export async function saveGeneratedFile(file: GeneratedFile): Promise<string> {
  const validated = validateFiles([file])[0];
  return saveDownload(validated.name, await serializeGeneratedFile(validated));
}

export function isDocumentFile(name: string): boolean { return /\.(docx|hwp|hwpx)$/i.test(name); }

const xml = (value: string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function checkGeneratedFormat(name: string) {
  if (/\.(doc|pdf|xls|xlsx|ppt|pptx|odt|ods|odp|epub|rtf|hwt|zip|rar|7z|gz|tar|tgz|bz2|xz|zst|png|jpg|jpeg|gif|bmp|tif|tiff|webp|ico|exe|dll|msi|wasm|class|jar|ttf|woff|woff2|mp3|wav|flac|mp4|webm|sqlite|db|pkl|pickle|parquet|feather|npy|npz|rds|rda|sav|sas7bdat|dta|mat)$/i.test(name)) throw new Error('이 형식은 텍스트로 생성할 수 없습니다. 전용 변환 도구를 사용하세요.');
}

export function generatedFileBytes(file: GeneratedFile): Uint8Array {
  checkGeneratedFormat(file.name);
  if (/\.(hwp|hwpx)$/i.test(file.name)) throw new Error('HWP/HWPX는 Windows 데스크톱의 한컴 변환기가 필요합니다.');
  if (!/\.docx$/i.test(file.name)) return encoder.encode(file.content);
  const paragraphs = file.content.split(/\r?\n/).map(line => '<w:p><w:r>' + line.split('\t').map(text => `<w:t xml:space="preserve">${xml(text)}</w:t>`).join('<w:tab/>') + '</w:r></w:p>').join('');
  const parts = [
    { name: '[Content_Types].xml', content: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: '_rels/.rels', content: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', content: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}<w:sectPr/></w:body></w:document>` },
  ];
  return zipEntries(parts.map(part => ({ name: part.name, data: encoder.encode(part.content) })));
}

export async function serializeGeneratedFile(file: GeneratedFile): Promise<Uint8Array> {
  if (/\.(hwp|hwpx)$/i.test(file.name)) {
    if (!window.__TAURI_INTERNALS__) throw new Error('HWP/HWPX 생성은 한컴오피스가 설치된 Windows 데스크톱 앱에서 지원합니다.');
    const { invoke } = await import('@tauri-apps/api/core');
    return new Uint8Array(await invoke<number[]>('convert_hancom_document', { content: file.content, format: file.name.toLowerCase().endsWith('.hwpx') ? 'HWPX' : 'HWP' }));
  }
  return generatedFileBytes(file);
}

export function toolGeneratedFiles(calls: { name: string; status: string; generatedFiles?: GeneratedFile[]; args: string; rawArgs?: string }[]): GeneratedFile[] {
  return calls.filter(call => call.status === 'done').flatMap(call => {
    try {
      if (call.generatedFiles) return downloadFiles(call.generatedFiles);
      if (call.name === 'write_project_files' || call.name === 'create_download') {
        return downloadFiles(JSON.parse(call.rawArgs || call.args).files);
      }
    } catch { /* Older tool records may contain display arguments instead of JSON. */ }
    return [];
  });
}
