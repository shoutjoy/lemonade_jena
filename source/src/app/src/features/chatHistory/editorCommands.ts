export interface EditorEdit { content: string; start: number; end: number }

export function editLines(content: string, start: number, end: number, direction: 'up' | 'down' | 'duplicate'): EditorEdit | null {
  if (direction === 'duplicate' && start !== end) {
    const selected = content.slice(start, end);
    return { content: content.slice(0, end) + selected + content.slice(end), start: end, end: end + selected.length };
  }
  const lines = content.split('\n');
  const first = content.slice(0, start).split('\n').length - 1;
  const last = content.slice(0, end > start && content[end - 1] === '\n' ? end - 1 : end).split('\n').length - 1;
  const block = lines.slice(first, last + 1);
  if (direction === 'duplicate') {
    const offset = lines[first].length + 1;
    lines.splice(first + 1, 0, ...block);
    return { content: lines.join('\n'), start: start + offset, end: end + offset };
  }
  if (direction === 'up' ? first === 0 : last === lines.length - 1) return null;
  const offset = direction === 'up' ? -(lines[first - 1].length + 1) : lines[last + 1].length + 1;
  if (direction === 'up') lines.splice(first - 1, block.length + 1, ...block, lines[first - 1]);
  else lines.splice(first, block.length + 1, lines[last + 1], ...block);
  return { content: lines.join('\n'), start: Math.min(content.length, start + offset), end: Math.min(content.length, end + offset) };
}
