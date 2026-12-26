export interface TextRange { start: number; end: number }
export interface MultiSelection { content: string; ranges: TextRange[]; primary: number }

export function selectOccurrences(content: string, start: number, end: number): MultiSelection | null {
  const wholeWord = start === end;
  if (wholeWord) {
    const words = content.matchAll(/[\p{L}\p{N}\p{M}_$]+/gu);
    const token = Array.from(words).find(match => match.index <= start && match.index + match[0].length >= start);
    if (!token) return null;
    start = token.index; end = start + token[0].length;
  }
  const needle = content.slice(start, end);
  if (!needle) return null;
  const ranges: TextRange[] = [];
  let primary = 0;
  for (let offset = 0; offset <= content.length - needle.length;) {
    const index = content.indexOf(needle, offset);
    if (index < 0) break;
    const before = /[\p{L}\p{N}\p{M}_$]$/u.test(content.slice(Math.max(0, index - 2), index));
    const after = /^[\p{L}\p{N}\p{M}_$]/u.test(content.slice(index + needle.length, index + needle.length + 2));
    if (!wholeWord || (!before && !after)) {
      if (index <= start) primary = ranges.length;
      ranges.push({ start: index, end: index + needle.length });
    }
    offset = index + needle.length;
  }
  return ranges.length ? { content, ranges, primary } : null;
}

export function mirrorInput(selection: MultiSelection, value: string): MultiSelection | null {
  const { content, ranges, primary } = selection;
  const anchor = ranges[primary];
  let start = 0, end = content.length, nextEnd = value.length;
  while (start < anchor.start && start < nextEnd && content[start] === value[start]) start++;
  while (end > anchor.end && nextEnd > start && content[end - 1] === value[nextEnd - 1]) { end--; nextEnd--; }
  const inserted = value.slice(start, nextEnd);
  const edits = ranges.map(range => ({ start: range.start + start - anchor.start, end: range.end + end - anchor.end }));
  if (edits.some((edit, index) => edit.start < 0 || edit.end > content.length || edit.start > edit.end || (index > 0 && edit.start < edits[index - 1].end))) return null;
  let result = '', offset = 0;
  const nextRanges = edits.map(edit => {
    result += content.slice(offset, edit.start) + inserted;
    offset = edit.end;
    return { start: result.length, end: result.length };
  });
  result += content.slice(offset);
  return { content: result, ranges: nextRanges, primary };
}
