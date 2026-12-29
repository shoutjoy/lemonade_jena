import type { AgentStats } from '../../api';
import type { AgentEvent, AgentMode } from './codingAgent';

export type AgentHistory = {
  id: string; task: string; model: string; scope: string; mode: AgentMode; projectPath?: string;
  created: number; updated: number; status: 'running' | 'done' | 'stopped' | 'error';
  events: AgentEvent[]; stats?: AgentStats;
};

let database: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('lemonade-agent-history', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('tasks', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = undefined; reject(request.error); };
    request.onblocked = () => { database = undefined; reject(new Error('다른 앱 창을 닫고 히스토리를 다시 여세요.')); };
  });
}

let writes: Promise<void> = Promise.resolve();
function mutate(action: (store: IDBObjectStore) => void): Promise<void> {
  const write = writes.catch(() => {}).then(async () => {
    const database = await db();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('tasks', 'readwrite');
      action(transaction.objectStore('tasks'));
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  });
  writes = write;
  return write;
}

export function saveAgentHistory(record: AgentHistory): Promise<void> {
  // Editor handles expire across restarts; historical changes must stay read-only.
  const snapshot: AgentHistory = {
    id: record.id, task: record.task, model: record.model, scope: record.scope, mode: record.mode, projectPath: record.projectPath,
    created: record.created, updated: record.updated, status: record.status, stats: record.stats && { ...record.stats },
    events: record.events.map(({ kind, text, name, before, after, timestamp, streamId, streamState }) => ({ kind, text, name, before, after, timestamp, streamId, streamState })),
  };
  return mutate(store => { store.put(snapshot); });
}

export function deleteAgentHistory(id: string): Promise<void> {
  return mutate(store => { store.delete(id); });
}

export async function loadAgentHistory(): Promise<AgentHistory[]> {
  await writes.catch(() => {});
  const database = await db();
  return new Promise((resolve, reject) => {
    const request = database.transaction('tasks').objectStore('tasks').getAll();
    request.onsuccess = () => resolve((request.result as AgentHistory[])
      .map(record => ({ ...record, status: record.status === 'running' ? 'stopped' as const : record.status, events: record.events.map(event => event.kind === 'stream' && event.streamState === 'receiving' ? { ...event, streamState: 'interrupted' as const } : event) }))
      .sort((a, b) => b.created - a.created));
    request.onerror = () => reject(request.error);
  });
}
