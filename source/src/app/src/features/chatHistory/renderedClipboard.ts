import DOMPurify from 'dompurify';

const TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col', 'div', 'span', 'a', 'strong', 'em', 'b', 'i', 'u', 's', 'del', 'ins', 'mark', 'sub', 'sup', 'small', 'blockquote', 'pre', 'code', 'kbd', 'var', 'samp', 'details', 'summary', 'figure', 'figcaption', 'abbr', 'cite', 'q', 'time', 'ruby', 'rt', 'rp'];
const STYLES = ['font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration-line', 'text-align', 'vertical-align', 'white-space', 'line-height'];

function renderedText(node: Node, depth = 0): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent || '';
    return node.parentElement?.closest('pre, code') ? text : (!text.trim() && text.includes('\n') ? '' : text.replace(/\s+/g, ' '));
  }
  if (!(node instanceof HTMLElement)) return '';
  const children = () => Array.from(node.childNodes).map(child => renderedText(child, depth)).join('');
  if (node.tagName === 'BR') return '\n';
  if (node.tagName === 'PRE') return (node.textContent || '') + '\n\n';
  if (node.tagName === 'TABLE') return Array.from((node as HTMLTableElement).rows).map(row => Array.from(row.cells).map(cell => renderedText(cell).trim().replace(/\n+/g, ' ')).join('\t')).join('\n') + '\n\n';
  if (node.tagName === 'UL' || node.tagName === 'OL') {
    const start = node instanceof HTMLOListElement ? node.start : 1;
    return Array.from(node.children).map((item, index) => {
      const marker = node.tagName === 'OL' ? `${start + index}. ` : '• ';
      return `${'  '.repeat(depth)}${marker}${Array.from(item.childNodes).map(child => renderedText(child, depth + 1)).join('').trim()}\n`;
    }).join('') + '\n';
  }
  const text = children();
  return /^(H[1-6]|P|DIV|SECTION|BLOCKQUOTE|DT|DD|FIGURE|FIGCAPTION|DETAILS|SUMMARY)$/.test(node.tagName) ? text + (text.endsWith('\n') ? '' : '\n\n') : text;
}

export function renderedClipboardContent(source: HTMLElement): { html: string; text: string } {
  const clone = source.cloneNode(true) as HTMLElement;
  const originals = [source, ...Array.from(source.querySelectorAll<HTMLElement>('*'))];
  const copies = [clone, ...Array.from(clone.querySelectorAll<HTMLElement>('*'))];
  originals.forEach((original, index) => {
    const copy = copies[index];
    if (!(copy instanceof HTMLElement)) return;
    const computed = getComputedStyle(original);
    if (index > 0 && (computed.display === 'none' || computed.visibility === 'hidden' || original.hidden)) { copy.remove(); return; }
    copy.removeAttribute('style');
    for (const property of STYLES) copy.style.setProperty(property, computed.getPropertyValue(property));
    copy.removeAttribute('id');
    copy.removeAttribute('class');
  });
  // Use the source mapping because clipboard nodes no longer carry app class names.
  source.querySelectorAll('.code-block__header, .options-block__custom, button:not([data-option]), input, textarea, select, script, style, iframe, object, embed, audio, video').forEach(original => {
    const index = originals.indexOf(original as HTMLElement);
    copies[index]?.remove();
  });
  clone.querySelectorAll('button').forEach(button => {
    const paragraph = document.createElement('p'); paragraph.textContent = button.textContent; button.replaceWith(paragraph);
  });
  clone.querySelectorAll('img, svg').forEach(media => {
    const text = document.createElement('span'); text.textContent = media.getAttribute('alt') || media.getAttribute('aria-label') || ''; media.replaceWith(text);
  });
  clone.style.cssText = 'font-family:Arial,sans-serif;font-size:11pt;line-height:1.5;color:#111111;background-color:#ffffff;';
  clone.querySelectorAll<HTMLElement>('pre').forEach(element => { element.style.whiteSpace = 'pre-wrap'; element.style.backgroundColor = '#f5f5f5'; element.style.padding = '10px'; });
  clone.querySelectorAll<HTMLElement>('table').forEach(element => { element.style.borderCollapse = 'collapse'; element.setAttribute('border', '1'); element.style.width = '100%'; });
  clone.querySelectorAll<HTMLElement>('th, td').forEach(element => { element.style.border = '1px solid #777777'; element.style.padding = '6px 8px'; });
  clone.querySelectorAll<HTMLElement>('th').forEach(element => { element.style.backgroundColor = '#eeeeee'; element.style.fontWeight = 'bold'; });
  const html = DOMPurify.sanitize(clone.outerHTML, {
    ALLOWED_TAGS: TAGS, ALLOWED_ATTR: ['style', 'href', 'title', 'colspan', 'rowspan', 'scope', 'start', 'value', 'border', 'width', 'height', 'open'], ALLOW_DATA_ATTR: false,
  });
  const clean = document.createElement('div'); clean.innerHTML = html;
  const text = renderedText(clean).replace(/^\n+|\n+$/g, '');
  return { html, text };
}

export async function copyRenderedElementToClipboard(source: HTMLElement): Promise<void> {
  const { html, text } = renderedClipboardContent(source);
  if (window.__TAURI_INTERNALS__) {
    const { writeHtml } = await import('@tauri-apps/plugin-clipboard-manager');
    await writeHtml(html, text);
    return;
  }
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      return;
    } catch { /* Try the user-gesture-compatible copy event below. */ }
  }
  const active = document.activeElement as HTMLElement | null;
  const selection = document.getSelection();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange()) : [];
  const staging = document.createElement('div');
  staging.contentEditable = 'true'; staging.innerHTML = html; staging.style.cssText = 'position:fixed;left:-100000px;top:0;';
  const handleCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/html', html); event.clipboardData.setData('text/plain', text); event.preventDefault();
  };
  document.body.appendChild(staging); staging.focus({ preventScroll: true });
  const range = document.createRange(); range.selectNodeContents(staging); selection?.removeAllRanges(); selection?.addRange(range);
  document.addEventListener('copy', handleCopy);
  try { if (!document.execCommand('copy')) throw new Error('서식 복사에 실패했습니다.'); }
  finally {
    document.removeEventListener('copy', handleCopy); staging.remove(); selection?.removeAllRanges(); ranges.forEach(saved => selection?.addRange(saved)); active?.focus({ preventScroll: true });
  }
}
