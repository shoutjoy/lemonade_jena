export function editorOffsetTop(editor: HTMLTextAreaElement, offset: number): number {
  const style = getComputedStyle(editor);
  if (editor.wrap === 'off') return (editor.value.slice(0, offset).split('\n').length - 1) * (parseFloat(style.lineHeight) || 20);
  const mirror = document.createElement('div');
  for (const property of ['font', 'line-height', 'letter-spacing', 'tab-size', 'padding', 'box-sizing', 'white-space', 'overflow-wrap', 'word-break']) {
    mirror.style.setProperty(property, style.getPropertyValue(property));
  }
  Object.assign(mirror.style, { position: 'fixed', visibility: 'hidden', width: `${editor.clientWidth}px`, height: 'auto', left: '0', top: '0' });
  const text = document.createTextNode(editor.value + '\u200b');
  mirror.append(text);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    const start = Math.min(offset, editor.value.length);
    range.setStart(text, start);
    range.setEnd(text, start + 1);
    return range.getBoundingClientRect().top - mirror.getBoundingClientRect().top;
  } finally { mirror.remove(); }
}
