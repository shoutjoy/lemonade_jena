import { validateFiles, type GeneratedFile } from './generatedFiles';

export const OPEN_CODE_WORKSPACE = 'lemonade:open-code-workspace';
export const CHAT_DOCUMENT_CREATED = 'lemonade:chat-document-created';
export const PROJECT_FILE_DISCUSSION = 'lemonade:project-file-discussion';
export const AGENT_FILE_TARGET = 'lemonade:agent-file-target';
export const REQUEST_AGENT_FILE = 'lemonade:request-agent-file';
export interface OpenCodeRequest { target?: 'chat' | 'agent'; files?: GeneratedFile[]; projectFile?: string; toggle?: boolean; newDocument?: boolean }
export function openCodeWorkspace(request: OpenCodeRequest = {}) {
  window.dispatchEvent(new CustomEvent(OPEN_CODE_WORKSPACE, { detail: request }));
}

export function fileLanguage(name: string): { language: string; label: string } {
  const extension = name.split('.').pop()?.toLowerCase() || '';
  const languages: Record<string, [string, string]> = {
    r: ['r', 'R'], rmd: ['markdown', 'R Markdown'], py: ['python', 'Python'], js: ['javascript', 'JavaScript'], mjs: ['javascript', 'JavaScript'], cjs: ['javascript', 'JavaScript'],
    jsx: ['javascript', 'JavaScript JSX'], ts: ['typescript', 'TypeScript'], tsx: ['typescript', 'TypeScript JSX'],
    html: ['xml', 'HTML'], htm: ['xml', 'HTML'], css: ['css', 'CSS'], style: ['css', 'CSS'], scss: ['scss', 'SCSS'],
    txt: ['plaintext', '텍스트'], bat: ['dos', 'Windows Batch'], cmd: ['dos', 'Windows Batch'], ps1: ['powershell', 'PowerShell'],
    json: ['json', 'JSON'], md: ['markdown', 'Markdown'], yaml: ['yaml', 'YAML'], yml: ['yaml', 'YAML'],
    sh: ['bash', 'Shell'], sql: ['sql', 'SQL'], rs: ['rust', 'Rust'], java: ['java', 'Java'], xml: ['xml', 'XML'],
  };
  const [language, label] = languages[extension] || ['plaintext', extension ? extension.toUpperCase() : '텍스트'];
  return { language, label };
}

export function resolveProjectAsset(base: string, reference: string): string {
  const path = decodeURIComponent(reference.split(/[?#]/)[0]);
  if (!path || /[:\\]/.test(path) || path.startsWith('//')) throw new Error('프로젝트 내부 파일만 미리볼 수 있습니다.');
  const parts = path.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) throw new Error('폴더 밖의 참조는 미리볼 수 없습니다.'); parts.pop(); }
    else parts.push(part);
  }
  return validateFiles([{ name: parts.join('/'), content: '' }])[0].name;
}

export async function htmlPreview(file: GeneratedFile, read: (name: string) => Promise<string>, scripts: boolean): Promise<{ html: string; warnings: string[] }> {
  const document = new DOMParser().parseFromString(file.content, 'text/html');
  const warnings: string[] = [];
  document.querySelectorAll('base, meta[http-equiv], iframe, object, embed').forEach(node => node.remove());
  document.querySelectorAll('a[href]').forEach(node => node.removeAttribute('href'));
  if (!scripts) document.querySelectorAll('script').forEach(node => node.remove());
  let count = 0;
  let bytes = new TextEncoder().encode(file.content).length;
  for (const element of Array.from(document.querySelectorAll('link[rel="stylesheet"][href], script[src]'))) {
    const reference = element.getAttribute(element.tagName === 'LINK' ? 'href' : 'src')!;
    try {
      if (++count > 50) throw new Error('참조 파일은 최대 50개까지 지원합니다.');
      const name = resolveProjectAsset(file.name, reference);
      const content = await read(name);
      bytes += new TextEncoder().encode(content).length;
      if (bytes > 5 * 1024 * 1024) throw new Error('미리보기는 전체 5MB까지 지원합니다.');
      const inline = document.createElement(element.tagName === 'LINK' ? 'style' : 'script');
      if (element.getAttribute('type')) inline.setAttribute('type', element.getAttribute('type')!);
      inline.textContent = content.replace(/<\/(script|style)/gi, '<\\/$1');
      element.replaceWith(inline);
    } catch (error) { warnings.push(`${reference}: ${String(error)}`); element.remove(); }
  }
  const csp = document.createElement('meta');
  csp.httpEquiv = 'Content-Security-Policy';
  csp.content = `default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src ${scripts ? "'unsafe-inline'" : "'none'"}; connect-src 'none'; font-src data:; form-action 'none'; base-uri 'none'; frame-src 'none'`;
  document.head.prepend(csp);
  return { html: '<!doctype html>\n' + document.documentElement.outerHTML, warnings };
}
