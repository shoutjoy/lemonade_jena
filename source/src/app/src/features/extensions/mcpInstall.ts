import type { McpServerConfig } from '../../api';

export type ImportableMcp = Omit<McpServerConfig, 'id' | 'transport'> & { transport: 'stdio' | 'streamable-http' };

export function npmMcpConfig(packageSpec: string, name = packageSpec): ImportableMcp {
  const spec = packageSpec.trim();
  if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[a-z0-9.*^~+_-]+)?$/i.test(spec) || spec.length > 200) throw new Error('유효한 npm 패키지 이름과 버전을 입력해 주세요.');
  return { name, transport: 'stdio', command: 'npx', args: ['-y', spec], env: {}, timeout_ms: 120000, enabled: true };
}

export const PLAYWRIGHT_MCP: ImportableMcp = { ...npmMcpConfig('@playwright/mcp@latest', 'Playwright 브라우저'), args: ['-y', '@playwright/mcp@latest', '--browser', 'chrome', '--isolated'] };

export function parseMcpImport(text: string): ImportableMcp[] {
  if (new TextEncoder().encode(text).length > 256 * 1024) throw new Error('MCP JSON은 최대 256KB입니다.');
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('MCP JSON 객체를 입력해 주세요.');
  const object = parsed as Record<string, unknown>;
  const source = object.mcpServers || object.servers || (object.command || object.url ? { [String(object.name || 'Imported MCP')]: object } : null);
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('mcpServers 또는 servers에 서버 설정이 필요합니다.');
  const entries = Object.entries(source);
  if (!entries.length || entries.length > 50) throw new Error('MCP 설정은 1~50개까지 가져올 수 있습니다.');
  return entries.map(([name, value]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name}: 올바른 설정 객체가 필요합니다.`);
    const config = value as Record<string, unknown>;
    if (config.type === 'sse' || config.transport === 'sse') throw new Error(`${name}: 레거시 SSE는 지원하지 않습니다. Streamable HTTP 주소를 사용해 주세요.`);
    const base = { name: name.slice(0, 100), timeout_ms: 120000, enabled: true };
    if (config.url) {
      if (typeof config.url !== 'string') throw new Error(`${name}: URL은 문자열이어야 합니다.`);
      const url = new URL(config.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(`${name}: 자격 증명이 없는 HTTP(S) 주소가 필요합니다.`);
      let bearer_token = typeof config.bearer_token === 'string' ? config.bearer_token : '';
      if (config.headers) {
        if (typeof config.headers !== 'object' || Array.isArray(config.headers)) throw new Error(`${name}: headers가 올바르지 않습니다.`);
        for (const [key, header] of Object.entries(config.headers)) {
          if (key.toLowerCase() !== 'authorization' || typeof header !== 'string' || !/^Bearer \$\{[A-Za-z_][A-Za-z0-9_]*\}$/i.test(header)) throw new Error(name + ': 인증 헤더는 Bearer ${ENV_VARIABLE} 참조만 지원합니다.');
          bearer_token = header.replace(/^Bearer /i, '');
        }
      }
      if (bearer_token && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(bearer_token)) throw new Error(`${name}: 토큰 원문은 저장하지 않습니다. 환경 변수 참조를 사용해 주세요.`);
      return { ...base, transport: 'streamable-http', url: config.url, bearer_token };
    }
    if (typeof config.command !== 'string' || !config.command.trim()) throw new Error(`${name}: command 또는 url이 필요합니다.`);
    const args = config.args ?? [];
    if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) throw new Error(`${name}: args는 문자열 배열이어야 합니다.`);
    const env: Record<string, string> = {};
    if (config.env) {
      if (typeof config.env !== 'object' || Array.isArray(config.env)) throw new Error(`${name}: env 객체가 필요합니다.`);
      for (const [key, entry] of Object.entries(config.env)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || entry !== `\${${key}}`) throw new Error(name + ': 환경 변수는 NAME=${NAME} 참조만 저장합니다.');
        env[key] = String(entry);
      }
    }
    return { ...base, transport: 'stdio', command: config.command, args: args as string[], env, working_dir: typeof config.cwd === 'string' ? config.cwd : typeof config.working_dir === 'string' ? config.working_dir : '' };
  });
}
