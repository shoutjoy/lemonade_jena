import MarkdownIt from 'markdown-it';
import texmath from 'markdown-it-texmath';
import katex from 'katex';

export function markdownFormatting(md: MarkdownIt): void {
  // CommonMark punctuation boundaries reject **term (English)** followed by Korean.
  md.inline.ruler.before('emphasis', 'punctuation_strong', (state, silent) => {
    if (silent || !state.src.startsWith('**', state.pos)) return false;
    const start = state.pos;
    const scanned = state.scanDelims(start, true);
    const open = start + scanned.length < state.posMax && !/\s/u.test(state.src[start + scanned.length]);
    const close = start > 0 && !/\s/u.test(state.src[start - 1]);
    for (let i = 0; i < scanned.length; i++) {
      state.push('text', '', 0).content = '*';
      state.delimiters.push({
        marker: 0x2A, length: scanned.length, token: state.tokens.length - 1,
        end: -1, open, close,
      });
    }
    state.pos += scanned.length;
    return true;
  });

  registerMath(md);

  const codeMath = new MarkdownIt('zero');
  registerMath(codeMath);
  md.renderer.rules.code_inline = (tokens, index, options, env) => {
    const content = tokens[index].content;
    const children = codeMath.parseInline(content, env)[0].children || [];
    if (!children.some(token => token.tag === 'math')) {
      return `<code>${md.utils.escapeHtml(content)}</code>`;
    }
    let result = '';
    let literal = '';
    const flush = () => {
      if (literal) result += `<code>${md.utils.escapeHtml(literal)}</code>`;
      literal = '';
    };
    for (const token of children) {
      if (token.tag === 'math') {
        flush();
        result += codeMath.renderer.render([token], codeMath.options, env);
      } else {
        literal += token.content;
      }
    }
    flush();
    return result;
  };
}

function registerMath(md: MarkdownIt): void {
  const katexOptions = { throwOnError: false, output: 'html' as const, trust: false };
  md.use(texmath, { engine: katex, delimiters: ['dollars', 'brackets'], katexOptions });

  // Bracket display math may also appear within a paragraph in model output.
  const textRule = md.inline.ruler.getRules('')[0];
  md.inline.ruler.at('text', (state, silent) => {
    // The built-in text rule does not stop at forward-slash math aliases.
    const next = /\/[[(]/u.exec(state.src.slice(state.pos + 1, state.posMax));
    const max = state.posMax;
    if (next) state.posMax = state.pos + 1 + next.index;
    try { return textRule(state, silent); }
    finally { state.posMax = max; }
  });
  md.inline.ruler.before('text', 'bracket_math', (state, silent) => {
    const opening = state.src.slice(state.pos, state.pos + 2);
    if (!['\\[', '/[', '/('].includes(opening)) return false;
    const closing = opening[0] + (opening[1] === '[' ? ']' : ')');
    const end = state.src.indexOf(closing, state.pos + 2);
    if (end < 0 || end >= state.posMax) return false;
    const formula = state.src.slice(state.pos + 2, end);
    if (!formula.trim()) return false;
    if (!silent) {
      const token = state.push('bracket_math', 'math', 0);
      token.content = formula;
      token.markup = opening;
    }
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.bracket_math = (tokens, index) => katex.renderToString(tokens[index].content, {
    ...katexOptions, displayMode: tokens[index].markup[1] === '[',
  });
}
