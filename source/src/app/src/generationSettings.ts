import { storageKey } from './storage';

export interface ChatGenerationSettings {
  contextTokens: number;
  outputTokens: number;
  temperature: number;
  topP: number;
  limitTimeSeconds: number;
}

export const DEFAULT_CHAT_GENERATION_SETTINGS: ChatGenerationSettings = {
  contextTokens: 8192, outputTokens: 0, temperature: 0.4, topP: 0.9, limitTimeSeconds: 0,
};

const ranges: Record<keyof ChatGenerationSettings, [number, number]> = {
  contextTokens: [512, 1048576], outputTokens: [0, 1048576],
  temperature: [0, 2], topP: [0, 1], limitTimeSeconds: [0, 86400],
};

export function normalizeChatGenerationSettings(value: Partial<ChatGenerationSettings>): ChatGenerationSettings {
  const result = { ...DEFAULT_CHAT_GENERATION_SETTINGS };
  for (const key of Object.keys(result) as Array<keyof ChatGenerationSettings>) {
    const candidate = value[key];
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) continue;
    const [min, max] = ranges[key];
    result[key] = Math.max(min, Math.min(max, key === 'temperature' || key === 'topP' ? candidate : Math.floor(candidate)));
  }
  return result;
}

export function loadChatGenerationSettings(): ChatGenerationSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey('chat_generation_settings')) || '{}') || {};
    if (stored.version !== 2) {
      if (stored.outputTokens === 8192) stored.outputTokens = 0;
      if (stored.limitTimeSeconds === 580) stored.limitTimeSeconds = 0;
      const settings = normalizeChatGenerationSettings(stored);
      localStorage.setItem(storageKey('chat_generation_settings'), JSON.stringify({ ...settings, version: 2 }));
      return settings;
    }
    return normalizeChatGenerationSettings(stored);
  } catch { return { ...DEFAULT_CHAT_GENERATION_SETTINGS }; }
}

export function saveChatGenerationSettings(value: ChatGenerationSettings): ChatGenerationSettings {
  const settings = normalizeChatGenerationSettings(value);
  localStorage.setItem(storageKey('chat_generation_settings'), JSON.stringify({ ...settings, version: 2 }));
  return settings;
}

export function availableChatOutputTokens(contextTokens: number, promptTokens: number, outputCeiling: number): number {
  const reserve = Math.max(128, Math.ceil(contextTokens * 0.03));
  return Math.max(0, Math.min(outputCeiling > 0 ? Math.floor(outputCeiling) : Infinity, Math.floor(contextTokens - promptTokens - reserve)));
}

export function chatRequestDeadline(signal: AbortSignal | undefined, seconds: number): {
  signal: AbortSignal; timedOut: () => boolean; dispose: () => void;
} {
  const controller = new AbortController();
  let expired = false;
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = seconds > 0 ? setTimeout(() => { expired = true; controller.abort(); }, seconds * 1000) : undefined;
  return {
    signal: controller.signal, timedOut: () => expired,
    dispose: () => { if (timer !== undefined) clearTimeout(timer); signal?.removeEventListener('abort', abort); },
  };
}
