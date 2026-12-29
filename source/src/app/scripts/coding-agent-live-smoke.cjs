const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { webcrypto } = require('node:crypto');
const ts = require('typescript');
const { chromium } = require('playwright');

const app = path.resolve(__dirname, '..');
const folder = path.resolve(app, '../../../.test-work/agent-live-' + Date.now());
fs.mkdirSync(folder, { recursive: true });
const base = process.env.LEMONADE_AGENT_TEST_BASE_URL || 'http://127.0.0.1:13305';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Live smoke uses only a local server');
const model = 'Qwen3.5-4B-GGUF';
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 12 * 60 * 1000);
const project = { id: 'isolated-live-smoke', path: folder };
let events = [];
function safe(name) {
  assert.equal(typeof name, 'string');
  const resolved = path.resolve(folder, name);
  assert.ok(resolved.startsWith(folder + path.sep), 'Test path must remain in its fixture');
  return resolved;
}
const files = {
  activeProjectFile: () => null,
  async listProjectFiles() { return { files: fs.readdirSync(folder, { recursive: true }).filter(name => fs.statSync(safe(name)).isFile()), truncated: false }; },
  async readProjectFile(_, name) { return fs.readFileSync(safe(name), 'utf8'); },
  async writeProjectFiles(_, edits) {
    for (const edit of edits) {
      const target = safe(edit.name);
      assert.equal(fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null, edit.expectedContent);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, edit.content);
    }
  },
};
const generated = { validateFiles(edits) { for (const edit of edits) safe(edit.name); return edits; } };
function load(relative, dependencies = {}, extra = {}) {
  const module = { exports: {} };
  const source = fs.readFileSync(path.join(app, relative), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    module, exports: module.exports, TextEncoder, DOMException, AbortController, performance, crypto: webcrypto,
    window: { __TAURI_INTERNALS__: {}, dispatchEvent() {} }, Event, CustomEvent: class extends Event {},
    require(name) { assert.ok(name in dependencies, 'Unexpected dependency: ' + name); return dependencies[name]; }, ...extra,
  });
  return module.exports;
}
async function json(endpoint, options = {}) {
  const response = await fetch(base + endpoint, { method: options.method || 'GET', headers: { 'Content-Type': 'application/json' }, body: options.body ? JSON.stringify(options.body) : undefined, signal: AbortSignal.any([options.signal || controller.signal, AbortSignal.timeout(180000)]) });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 800)}`);
  return response.json();
}
const budget = load('src/features/agent/contextBudget.ts');
const conversation = load('src/features/agent/conversation.ts');
const streaming = load('src/features/agent/streaming.ts', {}, { TextDecoder });
const fileTools = load('src/tools/fileTools.ts', { '../features/chatHistory/generatedFiles': generated, '../features/chatHistory/projectWorkspace': files });
const settings = load('src/generationSettings.ts', { './storage': { storageKey: name => name } }, { setTimeout, clearTimeout });
const apiSource = fs.readFileSync(path.join(app, 'src/api.ts'), 'utf8');
const apiModule = { exports: {} };
vm.runInNewContext(ts.transpileModule('export class Client {' + apiSource.slice(apiSource.indexOf('  async agentReady('), apiSource.indexOf('  async chatCompletionOnce(')) + '}', { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
  module: apiModule, exports: apiModule.exports, DOMException, performance, ...budget, ...streaming, effectiveSlotContextSize: value => value, setInterval, clearInterval, chatRequestDeadline: settings.chatRequestDeadline,
});
const api = new apiModule.exports.Client();
api._json = json;
api._fetch = async (endpoint, options) => fetch(base + endpoint, { method: options.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options.body), signal: options.signal });
let latestHealth = {};
Object.defineProperty(api, 'loadedModels', { get: () => latestHealth.all_models_loaded || [] });
api.health = async signal => latestHealth = await json('/api/v1/health', { signal });
api.loadedModelContextSize = async runtime => runtime.recipe_options?.ctx_size || 4096;
api.loadModel = async (name, options) => json('/api/v1/load', { method: 'POST', body: { model_name: name, ...options, save_options: false } });
api.reloadModel = async (name, options) => { await json('/api/v1/unload', { method: 'POST', body: { model_name: name } }); return api.loadModel(name, options); };
const host = { Channel: class {}, async invoke(name, args) {
  assert.equal(name, 'run_project_command');
  assert.equal(args.command.trim(), 'node --check app.js');
  const result = spawnSync(process.execPath, ['--check', 'app.js'], { cwd: folder, encoding: 'utf8', timeout: 60000, windowsHide: true });
  return { stdout: result.stdout || '', stderr: result.stderr || '', exitCode: result.status, timedOut: Boolean(result.error) };
} };
const engine = load('src/features/agent/codingAgent.ts', {
  './contextBudget': budget, './conversation': conversation, './streaming': streaming, '../../api': { api },
  '../cloudAI/cloudAI': {}, '../../tools/fileTools': fileTools, '../../tools/selectionAgent': {},
  '../chatHistory/codeSelection': {}, '../chatHistory/generatedFiles': generated,
  '../chatHistory/projectWorkspace': files, '@tauri-apps/api/core': host,
});
const options = {
  model, project, signal: controller.signal, allowCommands: true,
  approveCommand: async command => command.trim() === 'node --check app.js',
  onEvent(event) { events.push(event); console.log(event.kind + ': ' + event.text.slice(0, 250)); },
};

(async () => {
  let browser, server;
  try {
    if (process.env.LEMONADE_AGENT_SMOKE_STREAM_ONLY === '1') {
      await api.agentReady(controller.signal, model);
      const updates = [];
      let finished = false;
      let early = false;
      const result = await api.agentCompletion(model, [
        { role: 'system', content: 'Call stream_probe exactly once with snippet print(42). No commentary.' },
        { role: 'user', content: 'Call the tool now.' },
      ], [{ type: 'function', function: { name: 'stream_probe', description: 'Return a short code snippet. This test does not execute code.', parameters: { type: 'object', properties: { snippet: { type: 'string' } }, required: ['snippet'], additionalProperties: false } } }], controller.signal, undefined, undefined, true, update => {
        updates.push(update);
        if (!finished && update.state === 'receiving' && update.tools.some(tool => tool.function.arguments)) early = true;
      });
      finished = true;
      assert.ok(early, 'actual model code must arrive before the response finishes');
      assert.equal(result.finishReason, 'tool_calls');
      JSON.parse(result.message.tool_calls[0].function.arguments);
      console.log(`PASS: actual local model SSE produced ${updates.length} previews before completion; no tool was executed.`);
      return;
    }
    await engine.runCodingAgent({ ...options, task: 'Create a tiny working browser counter app in index.html and app.js, no dependencies. Display a number initially 0 in an element id="count". Buttons with exact labels Increment and Reset must work. Use DOM event listeners. Keep each file below 1000 characters. Save real files and validate with exactly: node --check app.js. Do not run other commands.' });
    assert.ok(fs.existsSync(safe('index.html')) && fs.existsSync(safe('app.js')));
    const first = conversation.summarizeAgentRun({ task: 'Create browser counter with Increment and Reset', status: 'done', events });
    events = [];
    await engine.runCodingAgent({ ...options, conversation: [first], task: 'Extend that same counter app: add a button with exact label Decrement, which decreases the count by 1. Preserve Increment and Reset. Read current files before editing. Validate with exactly: node --check app.js. Do not run other commands.' });
    server = http.createServer((request, response) => {
      const name = request.url === '/' ? 'index.html' : request.url.slice(1).split('?')[0];
      try { response.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : 'text/html'); response.end(fs.readFileSync(safe(name))); }
      catch { response.writeHead(404); response.end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    assert.equal((await page.locator('#count').innerText()).trim(), '0');
    await page.getByRole('button', { name: 'Increment', exact: true }).click();
    assert.equal((await page.locator('#count').innerText()).trim(), '1');
    await page.getByRole('button', { name: 'Decrement', exact: true }).click();
    assert.equal((await page.locator('#count').innerText()).trim(), '0');
    await page.getByRole('button', { name: 'Increment', exact: true }).click();
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    assert.equal((await page.locator('#count').innerText()).trim(), '0');
    await page.screenshot({ path: path.join(folder, 'counter.png') });
    console.log('PASS: real local model created files, continued editing, validated syntax, and counter browser interactions passed. File/command adapters used; not native end-to-end. Fixture: ' + folder);
  } finally {
    clearTimeout(timer);
    if (browser) await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
    fs.writeFileSync(path.join(folder, 'events.json'), JSON.stringify(events, null, 2));
  }
})().catch(error => { clearTimeout(timer); console.error(error); process.exitCode = 1; });
