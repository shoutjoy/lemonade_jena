const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const slots = [];
let index = 0;
let pending = [];
const react = {
  createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
  useState(initial) {
    const i = index++;
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
    return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
  },
  useRef(initial) {
    const i = index++;
    if (!(i in slots)) slots[i] = { current: initial };
    return slots[i];
  },
  useMemo: fn => fn(),
  useCallback: fn => fn,
  useEffect(fn, deps) {
    const i = index++;
    const previous = slots[i];
    if (!previous || deps.some((dep, j) => dep !== previous.deps[j])) {
      pending.push(() => { previous?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; });
    }
  },
};
react.useLayoutEffect = react.useEffect;
class BrowserEvents extends EventTarget {
  addEventListener(name, listener, options) { super.addEventListener(name, listener, typeof options === 'boolean' ? { capture: options } : options); }
  removeEventListener(name, listener, options) { super.removeEventListener(name, listener, typeof options === 'boolean' ? { capture: options } : options); }
}
const window = new BrowserEvents();
let createdDocuments = 0;
window.addEventListener('created', () => createdDocuments++);
window.confirm = () => true;
const document = new BrowserEvents();
const context = vm.createContext({
  console, window, document, TextEncoder, TextDecoder, Blob, Response,
  CompressionStream, DecompressionStream, crypto: require('node:crypto').webcrypto,
  btoa, atob, requestAnimationFrame: fn => fn(),
  CustomEvent: class extends Event { constructor(name, options) { super(name); this.detail = options?.detail; } },
});
const cache = new Map();
const root = path.resolve(__dirname, '../src');
function load(filename) {
  filename = path.resolve(filename);
  if (cache.has(filename)) return cache.get(filename);
  const module = { exports: {} };
  cache.set(filename, module.exports);
  const requireModule = name => {
    if (name === 'react') return react;
    if (name === 'highlight.js') return { getLanguage: () => false };
    if (name.endsWith('WordWrap')) return { useWordWrap: () => [false], WrapButton: () => null };
    if (name.endsWith('editorHistory')) return {
      ...load(path.join(root, 'features/chatHistory/editorHistory.ts')),
      readHistory: () => ({ then(fn) { fn(undefined); return { catch() {} }; } }),
      writeHistory: async () => {},
    };
    if (name.endsWith('projectWorkspace')) return { useProject: () => null, restoreRememberedProject: async () => null, setActiveProjectFile() {} };
    if (name.endsWith('codeSelection')) return load(path.join(root, 'features/chatHistory/codeSelection.ts'));
    if (name.endsWith('codeWorkspace')) return { OPEN_CODE_WORKSPACE: 'open', CHAT_DOCUMENT_CREATED: 'created', fileLanguage: () => ({ language: 'text', label: 'Text' }) };
    if (name.endsWith('generatedFiles')) return { validateFiles: files => files };
    return {};
  };
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText;
  vm.runInContext('(function(require,module,exports){' + source + '\n})', context)(requireModule, module, module.exports);
  cache.set(filename, module.exports);
  return module.exports;
}
const api = load(path.join(root, 'features/chatHistory/codeSelection.ts'));
const Workspace = load(path.join(root, 'components/CodeWorkspace.tsx')).default;
function render() {
  index = 0;
  const tree = Workspace({ disabled: false });
  const effects = pending; pending = [];
  effects.forEach(fn => fn());
  return tree;
}
function find(node, predicate) {
  if (Array.isArray(node)) { for (const child of node) { const found = find(child, predicate); if (found) return found; } }
  if (!node || typeof node !== 'object') return;
  if (predicate(node)) return node;
  return find(node.props?.children, predicate);
}
function editor() { return find(render(), node => node.type === 'textarea' && node.props['aria-label'] === '코드 파일 내용'); }
function open(content) {
  window.dispatchEvent(new context.CustomEvent('open', { detail: { files: [{ name: 'draft.md', content }] } }));
  render();
}

(async () => {
  await assert.rejects(api.beginDocumentStream('cursor'), /대상 파일/);
  render();
  open('Original');
  const session = await api.beginDocumentStream('cursor');
  assert.equal(editor().props.disabled, true);
  await session.update('안'); render();
  await session.update('안녕하세요');
  assert.equal(editor().props.value, '안녕하세요Original', 'updates must replace the streamed span, preserving surrounding text');
  session.end();
  assert.equal(editor().props.disabled, false);
  await assert.rejects(session.update('late'), /종료/);

  const append = await api.beginDocumentStream('append');
  await append.update('\nMore'); render();
  await append.update('\nMore text');
  assert.equal(editor().props.value, '안녕하세요Original\nMore text');
  await assert.rejects(api.beginDocumentStream('cursor'), /끝난 후/);
  append.end(); render();

  open('Before\r\nAfter');
  const cursor = await api.beginDocumentStream('cursor');
  await cursor.update('First\nSecond\n');
  assert.equal(editor().props.value, 'First\r\nSecond\r\nBefore\r\nAfter', 'streamed text must preserve CRLF');
  cursor.end(); render();

  const stopped = await api.beginDocumentStream('append');
  await stopped.update('partial'); render();
  stopped.end();
  assert.ok(editor().props.value.endsWith('partial'), 'ending a stream must retain partial content');
  assert.equal(editor().props.disabled, false);

  open('LeftRight');
  find(render(), node => node.type === 'button' && node.props.children.includes('편집')).props.onClick();
  let view = editor();
  view.props.ref.current = { selectionStart: 4, selectionEnd: 4 };
  view.props.onSelect();
  const middle = await api.beginDocumentStream('cursor');
  await middle.update(' inserted ');
  assert.equal(editor().props.value, 'Left inserted Right', 'the last editor cursor must survive focus moving to chat');
  find(render(), node => node.props?.['aria-label'] === 'draft.md 탭 닫기').props.onClick();
  assert.equal(editor().props.value, 'Left inserted Right', 'a streaming target cannot be closed');
  view = editor();
  view.props.onChange({ target: { value: 'External change', selectionStart: 0, selectionEnd: 0 } });
  render();
  await assert.rejects(middle.update('must not overwrite'), /문서가 변경/);
  middle.end();
  assert.equal(editor().props.value, 'External change');
  open('Before\r\nAfter');
  find(render(), node => node.type === 'button' && node.props.children.includes('편집')).props.onClick();
  view = editor();
  view.props.ref.current = { selectionStart: 2, selectionEnd: 4, setSelectionRange() {} };
  view.props.onSelect();
  await api.insertDocument('Inserted\n', 'line-below');
  assert.equal(editor().props.value, 'Before\r\nInserted\r\nAfter');
  await api.insertDocument('Tail', 'append');
  assert.equal(editor().props.value, 'Before\r\nInserted\r\nAfterTail');
  view = editor();
  view.props.ref.current = { selectionStart: 0, selectionEnd: 6, setSelectionRange() {} };
  view.props.onSelect();
  await api.insertDocument('Replaced', 'replace');
  assert.equal(editor().props.value, 'Replaced\r\nInserted\r\nAfterTail');
  await assert.rejects(api.insertDocument('invalid', 'replace'), /먼저 선택/);
  open('Last line');
  await api.insertDocument('Next line', 'line-below');
  assert.equal(editor().props.value, 'Last line\nNext line');
  window.dispatchEvent(new context.CustomEvent('open', { detail: { newDocument: true } }));
  assert.equal(editor().props.value, '', 'new document must open an empty editor');
  await api.insertDocument('# Answer\n\n**Markdown**', 'cursor');
  assert.equal(editor().props.value, '# Answer\n\n**Markdown**', 'insert the Markdown source without chat metadata');
  window.dispatchEvent(new context.CustomEvent('open', { detail: { newDocument: true } }));
  assert.equal(editor().props.value, '', 'new documents must have distinct tabs');
  assert.ok(find(render(), node => node.props?.['aria-label'] === '문서-2.md 탭 닫기'));
  assert.equal(createdDocuments, 2, 'each successful new document must enable the chat input');
  console.log('document-stream runtime tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
