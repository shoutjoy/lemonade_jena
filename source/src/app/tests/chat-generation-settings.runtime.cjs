const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => {
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS }, fileName: filename,
  }).outputText, filename);
};
const root = path.resolve(__dirname, '..');
const settings = require(path.join(root, 'src/generationSettings.ts'));
const { api } = require(path.join(root, 'src/api.ts'));
const configuration = require(path.join(root, 'src/modelConfiguration.ts'));
assert.equal(configuration.DEFAULT_CONTEXT_SIZE, 8192);
assert.equal(configuration.recipeOptionsForModel('gemma4-it-e4b-FLM', {
  id: 'gemma4-it-e4b-FLM', recipe: 'flm', labels: ['chat'],
}).ctx_size, 8192);
assert.deepEqual(settings.loadChatGenerationSettings(), {
  contextTokens: 8192, outputTokens: 0, temperature: 0.4, topP: 0.9, limitTimeSeconds: 0,
});
assert.equal(settings.availableChatOutputTokens(4096, 3399, 8192), 569);
assert.equal(settings.availableChatOutputTokens(8192, 3399, 8192), 4547);
assert.equal(settings.availableChatOutputTokens(8192, 8200, 8192), 0);
assert.equal(settings.availableChatOutputTokens(8192, 100, 256), 256);
assert.equal(settings.normalizeChatGenerationSettings({ topP: 2, contextTokens: -1 }).topP, 1);
assert.equal(settings.normalizeChatGenerationSettings({ limitTimeSeconds: 0.2 }).limitTimeSeconds, 0);
assert.equal(settings.availableChatOutputTokens(131072, 1000, 0), 126139);
assert.equal(settings.availableChatOutputTokens(131072, 1000, 256), 256);

const stored = new Map();
global.localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: key => stored.delete(key) };
stored.set('lemonade:chat_generation_settings', JSON.stringify({ outputTokens: 8192, limitTimeSeconds: 580, temperature: 0.6 }));
assert.equal(settings.loadChatGenerationSettings().outputTokens, 0);
assert.equal(settings.loadChatGenerationSettings().limitTimeSeconds, 0);
assert.equal(settings.loadChatGenerationSettings().temperature, 0.6);
settings.saveChatGenerationSettings({ ...settings.DEFAULT_CHAT_GENERATION_SETTINGS, outputTokens: 8192, limitTimeSeconds: 580 });
assert.equal(settings.loadChatGenerationSettings().outputTokens, 8192, 'explicit limits in version 2 must remain configurable');
assert.equal(settings.loadChatGenerationSettings().limitTimeSeconds, 580);
stored.clear();

const originalSetTimeout = global.setTimeout;
const originalClearTimeout = global.clearTimeout;
let expire;
global.setTimeout = (callback, milliseconds) => { assert.equal(milliseconds, 580000); expire = callback; return 123; };
global.clearTimeout = timer => assert.equal(timer, 123);
const parent = new AbortController();
const deadline = settings.chatRequestDeadline(parent.signal, 580);
assert.equal(deadline.signal.aborted, false);
expire();
assert.equal(deadline.signal.aborted, true);
assert.equal(deadline.timedOut(), true);
deadline.dispose();
global.setTimeout = originalSetTimeout;
global.clearTimeout = originalClearTimeout;

global.setTimeout = () => { throw new Error('unlimited generation must not start a deadline timer'); };
const unlimitedParent = new AbortController();
const unlimited = settings.chatRequestDeadline(unlimitedParent.signal, 0);
assert.equal(unlimited.signal.aborted, false);
unlimitedParent.abort();
assert.equal(unlimited.signal.aborted, true, 'Stop must still cancel unlimited requests');
assert.equal(unlimited.timedOut(), false);
unlimited.dispose();
global.setTimeout = originalSetTimeout;

async function main() {
  const bodies = [];
  const model = 'gemma4-it-e4b-FLM';
  api._healthData = { all_models_loaded: [{ model_name: model, recipe: 'flm', recipe_options: { ctx_size: 4096 } }] };
  api._fetch = async (_endpoint, options) => {
    bodies.push(options.body);
    const stream = `data: ${JSON.stringify({ choices: [{ delta: { content: 'Answer' }, finish_reason: 'stop' }], usage: { prompt_tokens: 2000, completion_tokens: 5 } })}\n\ndata: [DONE]\n\n`;
    let sent = false;
    return { body: { getReader: () => ({ read: async () => sent ? { done: true } : (sent = true, { value: new TextEncoder().encode(stream), done: false }) }) } };
  };
  const errors = [];
  await api.chatCompletion(model, [{ role: 'user', content: 'x'.repeat(4000) }], { onError: err => errors.push(err) });
  assert.equal(errors.length, 0);
  assert.equal(bodies[0].temperature, 0.4);
  assert.equal(bodies[0].top_p, 0.9);
  assert.equal(bodies[0].max_tokens, 2968, 'actual loaded 4096 context must cap the 8192 output ceiling');
  await api.chatCompletion(model, [{ role: 'user', content: 'x'.repeat(4000) }], { onError: err => errors.push(err) });
  assert.equal(bodies[1].max_tokens, 1968, 'prior measured prompt usage must correct an underestimated next prompt');
  await api.chatCompletion(model, [{ role: 'user', content: 'x'.repeat(4000) }], {
    params: { max_completion_tokens: 100 }, onError: err => errors.push(err),
  });
  assert.equal(bodies[2].max_completion_tokens, 100);
  assert.equal(bodies[2].max_tokens, undefined, 'never send conflicting output token parameter aliases');
  await api.chatCompletion(model, [{ role: 'user', content: 'x'.repeat(40000) }], { onError: err => errors.push(err) });
  assert.equal(bodies.length, 3, 'an exhausted budget must not send an impossible request');
  assert.match(errors[0].message, /Context limit reached/);
  api._healthData.all_models_loaded[0].recipe_options.ctx_size = 131072;
  await api.chatCompletion(model, [{ role: 'user', content: 'Hello' }], { params: { enable_thinking: true } });
  assert.ok(bodies[3].max_tokens > 8192, 'maximum mode must use the actual context beyond the old ceiling');
  assert.equal(bodies[3].think, true, 'FLM requires think, not top-level enable_thinking');
  assert.deepEqual(bodies[3].chat_template_kwargs, { enable_thinking: true });
  await api.chatCompletion(model, [{ role: 'user', content: 'Hello' }], { params: { enable_thinking: false, max_tokens: 32 } });
  assert.equal(bodies[4].think, false);
  assert.equal(bodies[4].chat_template_kwargs.enable_thinking, false);
  assert.equal(bodies[4].max_tokens, 32);
  console.log('chat-generation-settings: all assertions passed');
}
main().catch(error => { console.error(error); process.exit(1); });
