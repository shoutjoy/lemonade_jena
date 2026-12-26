const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/cloudAI/cloudAI.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
let disk = null;
let failWrite = false;
let saves = 0;
function session() {
  const storage = new Map();
  const api = {};
  vm.runInNewContext(code, {
    exports: api, crypto: webcrypto, URL, Event,
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    window: { __TAURI_INTERNALS__: {}, dispatchEvent() {} },
    require(name) {
      if (name.includes('contextBudget')) return {};
      if (name === '@tauri-apps/api/core') return { invoke: async (command, args) => {
        if (command === 'load_cloud_ai_settings') return { path: 'test/cloud-ai.json', data: disk };
        assert.equal(command, 'save_cloud_ai_settings');
        if (failWrite) throw new Error('fixture write denied');
        saves++;
        disk = JSON.parse(JSON.stringify(args.data));
      } };
      throw Error(name);
    },
  });
  return { api, storage };
}
(async () => {
  let { api, storage } = session();
  await api.initializeCloudSettings();
  const profile = api.createCloudProfile('groq');
  const settings = { profiles: [profile], roles: { chat: profile.id, plan: 'local', agent: profile.id } };
  api.setCloudApiKey(profile.id, 'fixture-secret');
  api.saveCloudSettings(settings);
  await api.flushCloudSettings();
  assert.equal(disk.apiKeys[profile.id], 'fixture-secret');
  assert.equal(disk.settings.profiles[0].contextTokens, profile.contextTokens);
  assert.doesNotMatch([...storage.values()].join(''), /fixture-secret/);
  ({ api } = session());
  await api.initializeCloudSettings();
  assert.equal(api.captureCloudConfig('chat').apiKey, 'fixture-secret');
  assert.equal(api.loadCloudSettings().roles.agent, profile.id);
  api.setCloudApiKey(profile.id, '');
  api.saveCloudSettings(settings);
  await api.flushCloudSettings();
  assert.deepEqual(disk.apiKeys, {});
  api.setCloudApiKey(profile.id, 'removed-secret');
  api.saveCloudSettings(settings);
  api.saveCloudSettings({ profiles: [], roles: { chat: 'local', plan: 'local', agent: 'local' } });
  await api.flushCloudSettings();
  assert.equal(disk.settings.profiles.length, 0);
  assert.deepEqual(disk.apiKeys, {});
  failWrite = true;
  api.saveCloudSettings(settings);
  await assert.rejects(api.flushCloudSettings(), /write denied/);
  failWrite = false;
  api.saveCloudSettings(settings);
  await api.flushCloudSettings();
  const previousSaves = saves;
  disk = { version: 99 };
  ({ api } = session());
  await api.initializeCloudSettings();
  assert.match(api.cloudStorageStatus(), /저장을 중지/);
  assert.throws(() => api.saveCloudSettings(settings), /저장을 중지/);
  assert.equal(saves, previousSaves);
  assert.equal(disk.version, 99);
  console.log('Cloud settings: native persistence, restart, key removal, queued saves and failures passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
