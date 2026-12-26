const HOST = 'com.lemonade.jena.bridge';
let nativePort;
const targets = new Map();
let nativeError = '';
let nativeReady = false;
let nativeInstance = '';

function connect() {
  if (nativePort) return nativePort;
  const port = chrome.runtime.connectNative(HOST);
  nativePort = port;
  port.onMessage.addListener(async message => {
    if (message.type === 'ready') { nativeReady = true; nativeInstance = message.instance || ''; nativeError = ''; return; }
    if (message.type !== 'apply' || typeof message.requestId !== 'string') return;
    const record = targets.get(message.payload?.targetId);
    let reply;
    if (!record) reply = { ok: false, code: 'disconnected', error: '연결한 웹 입력 칸이 없습니다.' };
    else {
      try {
        reply = await chrome.tabs.sendMessage(record.tabId, { channel: 'lemonade-bridge', ...message.payload }, { frameId: record.frameId, documentId: record.documentId });
      } catch { reply = { ok: false, code: 'disconnected', error: '페이지가 바뀌거나 입력 칸이 닫혔습니다. 다시 연결하세요.' }; }
    }
    if (nativePort === port) port.postMessage({ type: 'ack', requestId: message.requestId, ...reply });
  });
  for (const [id, record] of targets) port.postMessage({ type: 'register', targetId: id, title: record.title, rich: record.rich, origin: record.origin });
  port.onDisconnect.addListener(() => { nativeReady = false; nativeError = chrome.runtime.lastError?.message || '브릿지 연결이 끊겼습니다.'; if (nativePort === port) nativePort = undefined; if (targets.size) setTimeout(() => { try { connect(); } catch { } }, 3000); });
  return port;
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.type === 'register' && sender.tab && typeof sender.frameId === 'number') {
    let origin;
    try { origin = new URL(sender.url).origin; if (!/^https?:\/\//.test(origin)) throw new Error(); }
    catch { reply({ ok: false, error: '이 페이지에는 연결할 수 없습니다.' }); return; }
    const id = `${sender.tab.id}:${sender.frameId}:${sender.documentId || 'page'}:${message.targetId}`;
    const record = { tabId: sender.tab.id, frameId: sender.frameId, documentId: sender.documentId, title: sender.tab.title || origin, rich: !!message.rich, origin, targetId: message.targetId };
    targets.set(id, record);
    try { connect().postMessage({ type: 'register', targetId: id, title: record.title, rich: record.rich, origin }); reply({ ok: true, targetId: id }); }
    catch (error) { reply({ ok: false, error: String(error) }); }
    return;
  }
  if (message.type === 'popup-status' && !sender.tab) {
    reply({ count: targets.size, connected: nativeReady, error: nativeError });
  }
});
