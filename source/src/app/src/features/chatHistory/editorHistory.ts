// File contents stay in this WebView's IndexedDB; they are never sent to a server.
export interface Revision { start: number; removed: string; inserted: string; at: number }
export interface EditorHistory {
  key: string; name: string; initial: string; baseline: string; base: string;
  content: string; cursor: number; edits: Revision[]; updated: number;
}
export function createHistory(key: string, name: string, content: string): EditorHistory {
  return { key, name, initial: content, baseline: content, base: content, content, cursor: 0, edits: [], updated: Date.now() };
}
export function recordEdit(history: EditorHistory, content: string): EditorHistory {
  if (content === history.content) return history;
  const before = history.content;
  let start = 0, end = before.length, nextEnd = content.length;
  while (start < end && start < nextEnd && before[start] === content[start]) start++;
  while (end > start && nextEnd > start && before[end - 1] === content[nextEnd - 1]) { end--; nextEnd--; }
  const edits = history.edits.slice(0, history.cursor);
  edits.push({ start, removed: before.slice(start, end), inserted: content.slice(start, nextEnd), at: Date.now() });
  let base = history.base;
  // Keep the pinned original and confirmed baseline even when trimming old undo steps.
  let size = edits.reduce((sum, edit) => sum + edit.removed.length + edit.inserted.length, 0);
  while (edits.length > 2000 || (size > 10 * 1024 * 1024 && edits.length > 1)) {
    const first = edits.shift()!;
    base = base.slice(0, first.start) + first.inserted + base.slice(first.start + first.removed.length);
    size -= first.removed.length + first.inserted.length;
  }
  return { ...history, base, edits, content, cursor: edits.length, updated: Date.now() };
}
export function moveHistory(history: EditorHistory, cursor: number): EditorHistory {
  cursor = Math.max(0, Math.min(cursor, history.edits.length));
  let content = history.content;
  for (let i = history.cursor; i > cursor; i--) {
    const edit = history.edits[i - 1];
    content = content.slice(0, edit.start) + edit.removed + content.slice(edit.start + edit.inserted.length);
  }
  for (let i = history.cursor; i < cursor; i++) {
    const edit = history.edits[i];
    content = content.slice(0, edit.start) + edit.inserted + content.slice(edit.start + edit.removed.length);
  }
  return { ...history, cursor, content, updated: Date.now() };
}

// Linear-space line alignment. Unique unchanged lines anchor separate changed blocks.
export function changedLines(before: string, after: string): Set<number> {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  const changed = new Set<number>();
  const walk = (lo: number, hi: number, start: number, end: number, depth: number) => {
    while (lo < hi && start < end && a[lo] === b[start]) { lo++; start++; }
    while (lo < hi && start < end && a[hi - 1] === b[end - 1]) { hi--; end--; }
    if (lo === hi && start === end) return;
    const old = new Map<string, number>(); const fresh = new Map<string, number>();
    if (depth < 12) {
      for (let i = lo; i < hi; i++) old.set(a[i], old.has(a[i]) ? -1 : i);
      for (let i = start; i < end; i++) fresh.set(b[i], fresh.has(b[i]) ? -1 : i);
      // Select a middle anchor to keep recursion shallow and preserve unchanged islands.
      let anchor = -1;
      for (let i = start; i < end; i++) if (fresh.get(b[i]) === i && (old.get(b[i]) ?? -1) >= lo && (anchor < 0 || Math.abs(i - (start + end) / 2) < Math.abs(anchor - (start + end) / 2))) anchor = i;
      if (anchor >= 0) { const index = old.get(b[anchor])!; walk(lo, index, start, anchor, depth + 1); walk(index + 1, hi, anchor + 1, end, depth + 1); return; }
    }
    for (let i = start; i < end; i++) changed.add(i);
    if (start === end) changed.add(Math.min(start, b.length - 1)); // Deletions mark the adjacent line.
  };
  walk(0, a.length, 0, b.length, 0);
  return changed;
}

let database: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  return database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('lemonade-editor-history', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files', { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = undefined; reject(request.error); };
    request.onblocked = () => { database = undefined; reject(new Error('다른 창을 닫고 편집 이력을 다시 여세요.')); };
  });
}
export async function readHistory(key: string): Promise<EditorHistory | undefined> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const request = database.transaction('files').objectStore('files').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
let writes: Promise<void> = Promise.resolve();
export function writeHistory(history: EditorHistory): Promise<void> {
  const snapshot = structuredClone(history);
  const write = writes.catch(() => {}).then(async () => {
    const database = await db();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('files', 'readwrite');
      transaction.objectStore('files').put(snapshot);
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
  });
  writes = write;
  return write;
}
export async function listHistories(): Promise<EditorHistory[]> {
  const database = await db();
  return new Promise((resolve, reject) => {
    const request = database.transaction('files').objectStore('files').getAll();
    request.onsuccess = () => resolve(request.result.sort((a: EditorHistory, b: EditorHistory) => b.updated - a.updated));
    request.onerror = () => reject(request.error);
  });
}
