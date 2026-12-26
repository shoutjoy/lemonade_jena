(() => {
  if (globalThis.lemonadeDocumentBridge) return;
  globalThis.lemonadeDocumentBridge = true;
  const records = new Map();
  let focused;
  const button = document.createElement('button');
  button.textContent = 'Lemonade 연결';
  button.type = 'button';
  button.setAttribute('aria-label', '이 입력 칸을 Lemonade에 연결');
  Object.assign(button.style, { position: 'fixed', zIndex: '2147483647', bottom: '20px', right: '20px', padding: '12px 18px', border: '1px solid #8b7000', borderRadius: '8px', background: '#ffe783', color: '#111', font: '14px sans-serif', display: 'none' });
  document.documentElement.appendChild(button);
  const allowed = element => element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && ['text', 'search', 'url', 'tel'].includes(element.type)) || (element instanceof HTMLElement && element.isContentEditable);
  const value = element => element.isContentEditable ? element.innerText : element.value;
  document.addEventListener('focusin', event => {
    if (!allowed(event.target) || event.target.disabled || event.target.readOnly) return;
    focused = event.target; button.style.display = 'block';
  }, true);
  button.addEventListener('mousedown', event => event.preventDefault());
  button.addEventListener('click', async event => {
    if (!event.isTrusted || !focused?.isConnected || !allowed(focused)) return;
    const element = focused;
    const localId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const selection = window.getSelection();
    let range;
    if (element.isContentEditable && selection?.rangeCount && element.contains(selection.anchorNode)) { range = selection.getRangeAt(0).cloneRange(); range.collapse(false); }
    const record = { element, initial: value(element), position: element.isContentEditable ? 0 : element.selectionEnd, range, bindings: new Map() };
    records.set(localId, record);
    try {
      const result = await chrome.runtime.sendMessage({ type: 'register', targetId: localId, rich: element.isContentEditable });
      if (!result?.ok) throw new Error(result?.error || '브릿지에 연결할 수 없습니다.');
      records.set(result.targetId, record);
      element.style.outline = '2px solid #c4a200'; button.textContent = '연결됨 · 앱에서 대상을 새로 고치세요';
    } catch (error) { button.textContent = `연결 실패 · ${String(error)}`; }
  });
  const check = record => {
    if (!record?.element?.isConnected || !allowed(record.element) || record.element.disabled || record.element.readOnly) throw new Error('입력 칸이 닫히거나 수정할 수 없는 상태가 되었습니다.');
  };
  function htmlFragment(html) {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    const allowedTags = new Set('P BR H1 H2 H3 H4 H5 H6 STRONG EM B I U S DEL UL OL LI TABLE THEAD TBODY TFOOT TR TH TD PRE CODE BLOCKQUOTE DIV SPAN A HR'.split(' '));
    parsed.querySelectorAll('script,style,link,meta,iframe,object,embed,img,svg,audio,video,form,input,button').forEach(node => node.remove());
    for (const element of Array.from(parsed.body.querySelectorAll('*')).reverse()) {
      if (!allowedTags.has(element.tagName)) { element.replaceWith(...element.childNodes); continue; }
      for (const attr of Array.from(element.attributes)) if (!['colspan', 'rowspan', 'start', 'href'].includes(attr.name)) element.removeAttribute(attr.name);
      if (element.hasAttribute('href') && !/^(https?:|mailto:)/i.test(element.getAttribute('href'))) element.removeAttribute('href');
      if (['TH', 'TD'].includes(element.tagName)) { element.style.border = '1px solid #888'; element.style.padding = '6px'; }
      if (element.tagName === 'TABLE') element.style.borderCollapse = 'collapse';
      if (element.tagName === 'PRE') element.style.whiteSpace = 'pre-wrap';
    }
    const fragment = document.createDocumentFragment(); while (parsed.body.firstChild) fragment.appendChild(document.importNode(parsed.body.firstChild, true)), parsed.body.firstChild.remove();
    return fragment;
  }
  function current(area) {
    const record = area.record; check(record);
    if (record.element.isContentEditable) {
      if (!area.node?.isConnected || !record.element.contains(area.node)) throw new Error('웹 작성 영역이 바뀌었습니다. 전송을 중지했습니다.');
      return area.node.innerText.replace(/\r\n?/g, '\n');
    }
    const actual = record.element.value;
    if (actual !== area.prefix + area.expected + area.suffix) throw new Error('입력 칸 내용이 변경되었습니다. 전송을 중지했습니다.');
    return area.expected;
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || message.channel !== 'lemonade-bridge') return;
    (async () => {
      const record = records.get(message.targetId); check(record);
      if (message.action === 'bind') {
        if (value(record.element) !== record.initial) throw new Error('입력 칸 내용이 바뀌었습니다. 웹에서 다시 연결하세요.');
        record.bindings.set(message.bindingId, { record, position: record.position, range: record.range, text: record.initial, sessions: new Map() });
        return {};
      }
      const binding = record.bindings.get(message.bindingId);
      if (!binding) throw new Error('웹 입력 연결이 만료되었습니다. 다시 연결하세요.');
      if (message.action === 'unbind') { record.bindings.delete(message.bindingId); record.element.style.outline = ''; return {}; }
      if (message.action === 'begin') {
        const area = { record, expected: '' };
        if (record.element.isContentEditable) {
          const range = binding.range || document.createRange();
          if (!binding.range) { range.selectNodeContents(record.element); range.collapse(false); }
          if (!record.element.contains(range.startContainer)) throw new Error('작성 위치가 바뀌었습니다. 웹 입력 칸을 다시 연결하세요.');
          area.node = document.createElement('div'); area.node.style.whiteSpace = 'pre-wrap'; area.node.dataset.lemonadeOutput = message.sessionId;
          range.insertNode(area.node); const tail = document.createRange(); tail.setStartAfter(area.node); tail.collapse(true); binding.range = tail;
        } else {
          if (record.element.value !== binding.text) throw new Error('입력 칸 내용이 변경되었습니다. 다시 연결하세요.');
          area.prefix = binding.text.slice(0, binding.position); area.suffix = binding.text.slice(binding.position);
        }
        binding.sessions.set(message.sessionId, area); return { text: '' };
      }
      const area = binding.sessions.get(message.sessionId);
      if (!area) throw new Error('웹 전송 세션이 종료되었습니다.');
      if (message.action === 'end') { binding.sessions.delete(message.sessionId); return {}; }
      const before = current(area);
      if (before !== message.expected) throw new Error('웹 작성 영역이 변경되었습니다.');
      if (message.action === 'read') return { text: before };
      if (message.action === 'write') {
        if (record.element.isContentEditable) area.node.textContent = message.text;
        else {
          const element = record.element, first = element.selectionStart, last = element.selectionEnd;
          const previousEnd = area.prefix.length + area.expected.length;
          const setter = Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set;
          setter.call(element, area.prefix + message.text + area.suffix);
          const shift = message.text.length - area.expected.length;
          if (typeof first === 'number' && typeof last === 'number' && !['email'].includes(element.type)) element.setSelectionRange(first >= previousEnd ? first + shift : first, last >= previousEnd ? last + shift : last);
          binding.text = element.value; binding.position = area.prefix.length + message.text.length;
        }
        record.element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: null }));
        area.expected = message.text;
        await new Promise(resolve => setTimeout(resolve, 0));
        if (current(area) !== message.text) throw new Error('웹 편집기가 입력을 유지하지 않았습니다. 전용 연결기가 필요합니다.');
        return { text: area.expected };
      }
      if (message.action === 'format' && record.element.isContentEditable) {
        area.node.replaceChildren(htmlFragment(message.html)); record.element.dispatchEvent(new InputEvent('input', { bubbles: true }));
        area.expected = current(area); return { text: area.expected };
      }
      throw new Error('지원하지 않는 웹 입력 동작입니다.');
    })().then(result => reply({ ok: true, result }), error => reply({ ok: false, code: 'conflict', error: error.message }));
    return true;
  });
})();
