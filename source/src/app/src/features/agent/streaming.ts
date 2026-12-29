export type AgentStreamUpdate = {
  id: string; content: string;
  tools: Array<{ id: string; type: 'function'; function: { name: string; arguments: string }; extra_content?: unknown }>;
  state: 'receiving' | 'received' | 'interrupted' | 'truncated';
};

export function createAgentStream(onUpdate?: (update: AgentStreamUpdate) => void) {
  const id = crypto.randomUUID();
  let content = '';
  let finishReason: string | null = null;
  let usage: unknown;
  let timings: unknown;
  let last = -Infinity;
  const tools = new Map<number, AgentStreamUpdate['tools'][number]>();
  const publish = (state: AgentStreamUpdate['state'] = 'receiving', force = false) => {
    if (!onUpdate || (!force && performance.now() - last < 100)) return;
    last = performance.now();
    onUpdate({ id, content, tools: [...tools.values()].map(tool => ({ ...tool, function: { ...tool.function } })), state });
  };
  const consume = (chunk: Record<string, any>) => {
    if (chunk.error) throw new Error(String(chunk.error.message || 'Agent 스트림 오류'));
    if (chunk.usage) usage = chunk.usage;
    if (chunk.timings) timings = chunk.timings;
    const choice = chunk.choices?.find((item: any) => item.index === 0) || chunk.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const delta = choice.delta || {};
    if (typeof delta.content === 'string') content += delta.content;
    for (const part of delta.tool_calls || []) {
      if (!Number.isInteger(part.index) || part.index < 0 || part.index > 11) throw new Error('Agent 도구 스트림 인덱스가 올바르지 않습니다.');
      let tool = tools.get(part.index);
      if (!tool) { tool = { id: '', type: 'function', function: { name: '', arguments: '' } }; tools.set(part.index, tool); }
      if (part.id) tool.id = part.id;
      if (typeof part.function?.name === 'string') tool.function.name += part.function.name;
      if (typeof part.function?.arguments === 'string') tool.function.arguments += part.function.arguments;
      if (part.extra_content) tool.extra_content = part.extra_content;
    }
    if (content.length + [...tools.values()].reduce((size, tool) => size + tool.function.arguments.length, 0) > 2_000_000) throw new Error('Agent 스트림 크기 한도를 초과했습니다.');
    publish();
  };
  return {
    consume,
    interrupt() { publish('interrupted', true); },
    finish() {
      if (!finishReason) { publish('interrupted', true); throw new Error('Agent 스트림이 완료 표시 없이 끊겼습니다. 미완성 도구는 실행하지 않았습니다.'); }
      publish(finishReason === 'length' ? 'truncated' : 'received', true);
      return { choices: [{ message: { role: 'assistant', content, ...(tools.size ? { tool_calls: [...tools.values()] } : {}) }, finish_reason: finishReason }], usage, timings };
    },
  };
}

export async function readAgentStream(response: Response, signal: AbortSignal, onUpdate: (update: AgentStreamUpdate) => void): Promise<Record<string, any>> {
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    const data = await response.json();
    const message = data.choices?.[0]?.message;
    if (message) onUpdate({ id: crypto.randomUUID(), content: typeof message.content === 'string' ? message.content : '', tools: message.tool_calls || [], state: data.choices[0].finish_reason === 'length' ? 'truncated' : 'received' });
    return data;
  }
  if (!response.body) throw new Error('Agent 응답 스트림을 열지 못했습니다.');
  const stream = createAgentStream(onUpdate);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let terminal = false;
  let event: string[] = [];
  let eventSize = 0;
  const flush = () => {
    const data = event.join('\n'); event = []; eventSize = 0;
    if (data === '[DONE]') terminal = true;
    else if (data) stream.consume(JSON.parse(data));
  };
  const line = (value: string) => {
    if (!value) flush();
    else if (value.startsWith('data:')) {
      eventSize += value.length;
      if (eventSize > 2_000_000) throw new Error('Agent 스트림 이벤트 크기를 초과했습니다.');
      event.push(value.slice(5).replace(/^ /, ''));
    }
  };
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      if (signal.aborted) throw new DOMException('작업을 중지했습니다.', 'AbortError');
      const { value, done } = await reader.read();
      if (signal.aborted) throw new DOMException('작업을 중지했습니다.', 'AbortError');
      pending += decoder.decode(value, { stream: !done });
      let end: number;
      while ((end = pending.indexOf('\n')) >= 0) { line(pending.slice(0, end).replace(/\r$/, '')); pending = pending.slice(end + 1); }
      if (pending.length > 2_000_000) throw new Error('Agent 스트림 줄 크기를 초과했습니다.');
      if (done) { if (pending) line(pending.replace(/\r$/, '')); flush(); break; }
      if (terminal) break;
    }
    return stream.finish();
  } catch (error) { stream.interrupt(); throw error; }
  finally { signal.removeEventListener('abort', cancel); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

function partialString(args: string, key: string): string {
  const match = new RegExp('"' + key + '"\\s*:\\s*"').exec(args);
  if (!match) return '';
  let result = '';
  for (let i = match.index + match[0].length; i < args.length; i++) {
    const char = args[i];
    if (char === '"') break;
    if (char !== '\\') { result += char; continue; }
    const next = args[++i];
    if (!next) break;
    if (next === 'u') {
      const digits = args.slice(i + 1, i + 5);
      if (!/^[0-9a-fA-F]{4}$/.test(digits)) break;
      result += String.fromCharCode(parseInt(digits, 16)); i += 4;
    } else result += ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' } as Record<string, string>)[next] ?? next;
  }
  return result;
}

export function agentStreamPreview(update: AgentStreamUpdate): string {
  const parts = update.content ? [update.content] : [];
  for (const tool of update.tools) {
    const args = tool.function.arguments;
    const file = partialString(args, 'name');
    const code = partialString(args, 'content') || partialString(args, 'newText');
    parts.push(`[${tool.function.name || '도구 생성 중'}${file ? ' · ' + file : ''}]\n${code || args}`);
  }
  const text = parts.join('\n\n');
  return text.length > 60000 ? text.slice(0, 60000) + '\n[미리보기 60,000자 초과 · 이후 내용 생략]' : text || '모델 응답 수신 중…';
}
