import type { AgentStats, ChatMessage } from '../../api';
import { agentPromptTokens } from '../agent/contextBudget';

export type CloudRole = 'chat' | 'plan' | 'agent';
export type CloudProvider = 'aistudio' | 'groq' | 'exaone' | 'openai' | 'custom';
export type CloudProfile = {
  id: string; name: string; provider: CloudProvider; baseUrl: string; model: string;
  contextTokens: number; maxOutputTokens: number; temperature: number; timeoutSeconds: number;
};
export type CloudSettings = { profiles: CloudProfile[]; roles: Record<CloudRole, string> };
export type CloudSnapshot = { profile: CloudProfile; apiKey: string };
export const CLOUD_SETTINGS_EVENT = 'jena-cloud-ai-settings';
const STORAGE_KEY = 'jena_cloud_ai_settings_v1';
const keys = new Map<string, string>();
const isDesktop = () => typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__;
let storagePath = '';
let storageError = '';
let pendingSave: Promise<void> = Promise.resolve();

export function cloudStorageStatus(): string {
  return storageError || (isDesktop() ? `API 키와 설정은 로컬 JSON에 평문으로 저장됩니다: ${storagePath}` : '브라우저에서는 키를 현재 세션에만 보관합니다. 로컬 JSON 저장은 데스크톱 앱에서 지원합니다.');
}

export async function initializeCloudSettings(): Promise<void> {
  if (!isDesktop()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const result = await invoke<{ path: string; data: { version: number; settings: CloudSettings; apiKeys: Record<string, string> } | null }>('load_cloud_ai_settings');
    storagePath = result.path;
    if (!result.data) return;
    if (result.data.version !== 1 || !result.data.apiKeys || typeof result.data.apiKeys !== 'object' || Array.isArray(result.data.apiKeys)) throw new Error('저장 형식을 확인하세요.');
    const clean = validateCloudSettings(result.data.settings);
    const restored = new Map<string, string>();
    for (const profile of clean.profiles) {
      const key = result.data.apiKeys[profile.id];
      if (key !== undefined && typeof key !== 'string') throw new Error('API 키 형식을 확인하세요.');
      if (key?.trim()) restored.set(profile.id, key.trim());
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    keys.clear();
    restored.forEach((key, id) => keys.set(id, key));
  } catch {
    storageError = 'Cloud AI JSON을 불러오지 못했습니다. 기존 파일 보호를 위해 저장을 중지했습니다. user-settings/cloud-ai.json 파일과 접근 권한을 확인한 뒤 앱을 다시 여세요.';
  }
}

export function flushCloudSettings(): Promise<void> { return pendingSave; }

function persistCloudSettings(settings: CloudSettings): void {
  if (!isDesktop()) return;
  if (storageError) throw new Error(storageError);
  const data = { version: 1, settings, apiKeys: Object.fromEntries(settings.profiles.filter(profile => keys.has(profile.id)).map(profile => [profile.id, keys.get(profile.id)])) };
  pendingSave = pendingSave.catch(() => {}).then(async () => {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('save_cloud_ai_settings', { data });
  });
  void pendingSave.catch(() => {});
}
export const CLOUD_PROVIDERS: { id: CloudProvider; name: string; baseUrl: string; model: string; contextTokens: number; maxOutputTokens: number }[] = [
  { id: 'aistudio', name: 'AI Studio (Gemini)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite', contextTokens: 1048576, maxOutputTokens: 8192 },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', contextTokens: 32768, maxOutputTokens: 4096 },
  { id: 'exaone', name: 'LG EXAONE', baseUrl: 'https://api.exaone.ai/v1', model: 'k-exaone_v2.5', contextTokens: 524288, maxOutputTokens: 8192 },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1', contextTokens: 32768, maxOutputTokens: 8192 },
  { id: 'custom', name: 'OpenAI 호환', baseUrl: 'https://api.example.com/v1', model: '', contextTokens: 32768, maxOutputTokens: 4096 },
];

export function createCloudProfile(provider: CloudProvider): CloudProfile {
  const preset = CLOUD_PROVIDERS.find(candidate => candidate.id === provider);
  if (!preset) throw new Error('지원하지 않는 AI 공급자입니다.');
  const { id: _, ...fields } = preset;
  return { ...fields, id: crypto.randomUUID(), provider, temperature: 0.2, timeoutSeconds: 580 };
}

function integer(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${label}: ${min}~${max} 범위의 정수를 입력하세요.`);
  return value;
}

export function validateCloudSettings(value: CloudSettings): CloudSettings {
  if (!value || !Array.isArray(value.profiles) || value.profiles.length > 40 || !value.roles) throw new Error('AI 설정 형식이 올바르지 않습니다.');
  const ids = new Set<string>();
  const profiles = value.profiles.map(profile => {
    if (!profile || typeof profile.id !== 'string' || !profile.id || profile.id === 'local' || ids.has(profile.id)) throw new Error('AI 프로필 ID가 올바르지 않습니다.');
    ids.add(profile.id);
    if (!CLOUD_PROVIDERS.some(provider => provider.id === profile.provider)) throw new Error('지원하지 않는 공급자입니다.');
    if (typeof profile.name !== 'string' || !profile.name.trim() || typeof profile.model !== 'string' || !profile.model.trim()) throw new Error('프로필 이름과 모델 ID를 입력하세요.');
    const url = new URL(profile.baseUrl);
    if (url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('API 주소는 HTTPS 또는 로컬 HTTP 주소여야 합니다. 키·쿼리·비밀번호를 주소에 넣지 마세요.');
    if (url.pathname.replace(/\/$/, '').endsWith('/chat/completions')) throw new Error('API 주소에는 /chat/completions를 제외한 기본 주소를 입력하세요.');
    const contextTokens = integer(profile.contextTokens, 1024, 4194304, '전체 컨텍스트');
    const maxOutputTokens = integer(profile.maxOutputTokens, 1, contextTokens - 512, '최대 출력');
    if (typeof profile.temperature !== 'number' || !Number.isFinite(profile.temperature) || profile.temperature < 0 || profile.temperature > 2) throw new Error('Temperature는 0~2 범위여야 합니다.');
    return {
      id: profile.id, name: profile.name.trim(), provider: profile.provider, baseUrl: url.toString().replace(/\/+$/, ''), model: profile.model.trim(),
      contextTokens, maxOutputTokens, temperature: profile.temperature, timeoutSeconds: integer(profile.timeoutSeconds, 10, 600, '요청 대기 시간'),
    };
  });
  const roles = {} as Record<CloudRole, string>;
  for (const role of ['chat', 'plan', 'agent'] as CloudRole[]) {
    const id = value.roles[role];
    if (id !== 'local' && !ids.has(id)) throw new Error(`${role}에 사용할 모델 프로필을 선택하세요.`);
    roles[role] = id;
  }
  return { profiles, roles };
}

export function loadCloudSettings(): CloudSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return validateCloudSettings(JSON.parse(raw));
  } catch { /* A damaged client setting must not prevent the local model UI from opening. */ }
  return { profiles: [], roles: { chat: 'local', plan: 'local', agent: 'local' } };
}

export function saveCloudSettings(settings: CloudSettings): void {
  const clean = validateCloudSettings(settings);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  const ids = new Set(clean.profiles.map(profile => profile.id));
  for (const id of keys.keys()) if (!ids.has(id)) keys.delete(id);
  persistCloudSettings(clean);
  window.dispatchEvent(new Event(CLOUD_SETTINGS_EVENT));
}

export function getCloudApiKey(profileId: string): string { return keys.get(profileId) || ''; }
export function setCloudApiKey(profileId: string, key: string): void {
  if (key.trim()) keys.set(profileId, key.trim()); else keys.delete(profileId);
  window.dispatchEvent(new Event(CLOUD_SETTINGS_EVENT));
}

export function captureCloudConfig(role: CloudRole): CloudSnapshot | null {
  const settings = loadCloudSettings();
  const profile = settings.profiles.find(candidate => candidate.id === settings.roles[role]);
  return profile ? { profile: { ...profile }, apiKey: getCloudApiKey(profile.id) } : null;
}

export async function requestCloudCompletion(
  snapshot: CloudSnapshot, messages: ChatMessage[], signal: AbortSignal,
  tools: Record<string, unknown>[] = [], onStats?: (stats: AgentStats) => void, allowIncomplete = false,
): Promise<{ message: ChatMessage; finishReason: string }> {
  if (signal.aborted) throw new DOMException('작업을 중지했습니다.', 'AbortError');
  const profile = validateCloudSettings({ profiles: [snapshot.profile], roles: { chat: snapshot.profile.id, plan: 'local', agent: 'local' } }).profiles[0];
  if (!snapshot.apiKey.trim() && profile.provider !== 'custom') throw new Error(`${profile.name}: Cloud AI setting에서 API 키를 입력하고 저장하세요.`);
  if (profile.provider === 'exaone' && messages.some(message => Array.isArray(message.content) && message.content.some(part => part.type !== 'text'))) throw new Error('LG EXAONE 프로필은 텍스트 입력만 지원합니다.');
  const estimatedInput = agentPromptTokens(messages, tools);
  if (estimatedInput + profile.maxOutputTokens + Math.max(256, Math.ceil(profile.contextTokens * 0.05)) > profile.contextTokens) {
    throw new Error(`${profile.name}: 입력과 출력 예산이 설정한 컨텍스트를 초과합니다. Cloud AI setting에서 컨텍스트를 늘리거나 출력 한도·입력 자료를 줄이세요. 대화 내용은 자동으로 생략하지 않았습니다.`);
  }
  const body: Record<string, unknown> = { model: profile.model, messages, stream: false, temperature: profile.temperature,
    ...(profile.provider === 'openai' ? { max_completion_tokens: profile.maxOutputTokens } : { max_tokens: profile.maxOutputTokens }),
    ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
    ...(profile.provider === 'exaone' ? { reasoning_effort: 'low', chat_template_kwargs: { preserve_thinking: false } } : {}),
  };
  const url = `${profile.baseUrl}/chat/completions`;
  const started = performance.now();
  const data = await requestCloudJson(snapshot, url, body, signal);
  const choice = data.choices?.[0];
  if (!choice?.message || choice.message.role !== 'assistant') throw new Error(`${profile.name}: 올바른 assistant 응답을 받지 못했습니다.`);
  if (!['stop', 'tool_calls'].includes(choice.finish_reason) && !(allowIncomplete && !choice.message.tool_calls?.length && choice.finish_reason === 'length')) throw new Error(`${profile.name}: 응답이 완료되지 않았습니다 (${choice.finish_reason || 'unknown'}). 출력 한도를 늘리거나 입력을 줄이세요.`);
  if (!choice.message.tool_calls?.length && (typeof choice.message.content !== 'string' || !choice.message.content.trim())) throw new Error(`${profile.name}: 최종 답변이 비어 있습니다. 추론용 출력 한도를 늘리거나 모델 설정을 확인하세요.`);
  const count = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  const output = count(data.usage?.completion_tokens);
  onStats?.({ promptTokens: count(data.usage?.prompt_tokens), outputTokens: output, tokensPerSecond: output === null ? null : output / Math.max(0.001, (performance.now() - started) / 1000), speedSource: 'request' });
  return { message: choice.message, finishReason: choice.finish_reason };
}

async function requestCloudJson(snapshot: CloudSnapshot, url: string, body: Record<string, unknown> | null, signal: AbortSignal, after?: string): Promise<Record<string, any>> {
  if (signal.aborted) throw new DOMException('작업을 중지했습니다.', 'AbortError');
  let data: Record<string, any>;
  const isDesktop = typeof window !== 'undefined' && !!(window as any).__TAURI_INTERNALS__;
  if (isDesktop) {
    const { invoke } = await import('@tauri-apps/api/core');
    const id = crypto.randomUUID();
    const cancel = () => { void invoke('cancel_cloud_ai_request', { id }).catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      if (signal.aborted) throw new DOMException('작업을 중지했습니다.', 'AbortError');
      data = await invoke<Record<string, any>>('cloud_ai_request', { request: { id, url, apiKey: snapshot.apiKey, body, after, timeoutSeconds: snapshot.profile.timeoutSeconds } });
    } finally { signal.removeEventListener('abort', cancel); }
  } else {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, snapshot.profile.timeoutSeconds * 1000);
    try {
      if (signal.aborted) controller.abort();
      const response = await fetch(after ? `${url}?after=${encodeURIComponent(after)}` : url, { method: body === null ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...(snapshot.apiKey ? { Authorization: `Bearer ${snapshot.apiKey}` } : {}) }, body: body === null ? undefined : JSON.stringify(body), signal: controller.signal, redirect: 'error' });
      data = await response.json();
      if (!response.ok) throw new Error(`${snapshot.profile.name}: HTTP ${response.status}${data?.error?.message ? ` · ${String(data.error.message).split(snapshot.apiKey || '\u0000').join('[redacted]')}` : ''}`);
    } finally { clearTimeout(timer); signal.removeEventListener('abort', cancel); }
  }
  if (signal.aborted) throw new DOMException('작업을 중지했습니다.', 'AbortError');
  return data;
}

export async function listCloudModels(snapshot: CloudSnapshot, signal: AbortSignal): Promise<string[]> {
  const profile = validateCloudSettings({ profiles: [{ ...snapshot.profile, model: snapshot.profile.model || '_' }], roles: { chat: snapshot.profile.id, plan: 'local', agent: 'local' } }).profiles[0];
  if (!snapshot.apiKey.trim() && profile.provider !== 'custom') throw new Error('모델 목록을 불러오려면 API 키를 입력하세요.');
  const models = new Set<string>();
  const cursors = new Set<string>();
  let after: string | undefined;
  do {
    const data = await requestCloudJson({ ...snapshot, profile }, `${profile.baseUrl}/models`, null, signal, after);
    if (!Array.isArray(data.data)) throw new Error('공급자가 올바른 모델 목록을 반환하지 않았습니다.');
    for (const item of data.data) if (typeof item?.id === 'string' && item.id.trim()) models.add(item.id.trim());
    if (!data.has_more) break;
    const cursor = data.last_id || data.data.at(-1)?.id;
    if (typeof cursor !== 'string' || !cursor || cursors.has(cursor)) throw new Error('모델 목록의 다음 페이지를 확인할 수 없습니다.');
    cursors.add(cursor);
    after = cursor;
  } while (true);
  return [...models].sort((a, b) => a.localeCompare(b));
}
