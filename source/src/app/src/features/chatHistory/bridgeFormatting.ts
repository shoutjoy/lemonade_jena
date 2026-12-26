import MarkdownIt from 'markdown-it';

export type BridgeFormat = 'rich' | 'plain' | 'md';
interface Run { text: string; bold?: boolean; italic?: boolean }
export interface BridgeBlock { type: 'paragraph' | 'heading' | 'code' | 'table'; text?: string; level?: number; runs?: Run[]; rows?: string[][] }

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false });
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content || '');

export function bridgeFormatting(content: string, mode: BridgeFormat): { text: string; html: string; blocks: BridgeBlock[] } {
  if (mode === 'md') return { text: content.replace(/\r\n?/g, '\n'), html: '', blocks: [] };
  const tokens = markdown.parse(content, {});
  const blocks: BridgeBlock[] = [];
  const lists: { ordered: boolean; next: number }[] = [];
  let prefix = '', heading = 0, table: string[][] | undefined, row: string[] | undefined;
  const inline = (token: typeof tokens[number]): Run[] => {
    let bold = false, italic = false;
    const runs: Run[] = [];
    for (const child of token.children || []) {
      if (child.type === 'strong_open') bold = true;
      else if (child.type === 'strong_close') bold = false;
      else if (child.type === 'em_open') italic = true;
      else if (child.type === 'em_close') italic = false;
      else if (['text', 'code_inline', 'image'].includes(child.type)) runs.push({ text: child.content, bold, italic });
      else if (child.type === 'softbreak' || child.type === 'hardbreak') runs.push({ text: '\n' });
    }
    return runs;
  };
  for (const token of tokens) {
    if (token.type === 'heading_open') heading = Number(token.tag.slice(1));
    else if (token.type === 'heading_close') heading = 0;
    else if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') lists.push({ ordered: token.type === 'ordered_list_open', next: Number(token.attrGet('start') || 1) });
    else if (token.type === 'bullet_list_close' || token.type === 'ordered_list_close') lists.pop();
    else if (token.type === 'list_item_open') {
      const list = lists[lists.length - 1]; prefix = `${'  '.repeat(Math.max(0, lists.length - 1))}${list?.ordered ? `${list.next++}. ` : '• '}`;
    } else if (token.type === 'list_item_close') prefix = '';
    else if (token.type === 'table_open') table = [];
    else if (token.type === 'tr_open') row = [];
    else if (token.type === 'tr_close') { if (row) table?.push(row); row = undefined; }
    else if (token.type === 'table_close') { blocks.push({ type: 'table', rows: table }); table = undefined; }
    else if (token.type === 'inline') {
      const runs = inline(token); const text = runs.map(run => run.text).join('');
      if (row) row.push(text);
      else { if (prefix) runs.unshift({ text: prefix }); blocks.push({ type: heading ? 'heading' : 'paragraph', text: prefix + text, level: heading || undefined, runs }); prefix = ''; }
    } else if (token.type === 'fence' || token.type === 'code_block') blocks.push({ type: 'code', text: token.content.replace(/\n$/, '') });
  }
  const text = blocks.map(block => block.type === 'table' ? block.rows?.map(cells => cells.join('\t')).join('\n') || '' : block.text || '').join('\n\n');
  const body = markdown.render(content);
  const html = `<html><head><meta http-equiv="Content-Type" content="text/html;charset=utf-8"></head><body style="font-family:Arial,sans-serif;font-size:11pt;color:#111;background:#fff">${body.replace(/<table>/g, '<table border="1" style="border-collapse:collapse">').replace(/<(td|th)>/g, '<$1 style="border:1px solid #777;padding:6px">')}</body></html>`;
  return { text, html: mode === 'rich' ? html : '', blocks };
}
