import React, { useEffect, useRef, useState } from 'react';
import { CLOUD_PROVIDERS, createCloudProfile, loadCloudSettings, saveCloudSettings, getCloudApiKey, setCloudApiKey, requestCloudCompletion, listCloudModels, flushCloudSettings, cloudStorageStatus, type CloudProfile, type CloudRole, type CloudProvider } from '../features/cloudAI/cloudAI';
import { useFocusTrap } from '../hooks/useFocusTrap';
import './CloudAISettings.css';

const roles: [CloudRole, string][] = [['chat', 'Chat · 컨텍스트 읽기·분석'], ['plan', 'Plan · 코드 분석·계획'], ['agent', 'Agent · 코딩·실행']];
const apiKeyPages = [
  { provider: 'aistudio', name: 'AI Studio (Gemini)', url: 'https://aistudio.google.com/apikey' },
  { provider: 'groq', name: 'Groq', url: 'https://console.groq.com/keys' },
  { provider: 'exaone', name: 'LG EXAONE', url: 'https://docs.exaone.ai/ko/docs/overview' },
  { provider: 'openai', name: 'OpenAI', url: 'https://platform.openai.com/api-keys' },
];

function configuredProviders() {
  return new Set(loadCloudSettings().profiles.filter(profile => getCloudApiKey(profile.id).trim()).map(profile => profile.provider));
}

function openApiKeyPage(url: string) {
  const hostApi = (window as unknown as { api?: { openExternal?: (url: string) => void } }).api;
  if (hostApi?.openExternal) hostApi.openExternal(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

export default function CloudAISettings({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState(loadCloudSettings);
  const [configured, setConfigured] = useState(configuredProviders);
  const [selected, setSelected] = useState(settings.profiles[0]?.id || '');
  const [provider, setProvider] = useState<CloudProvider>('aistudio');
  const [key, setKey] = useState(() => getCloudApiKey(selected));
  const [notice, setNotice] = useState('');
  const [testing, setTesting] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelNotice, setModelNotice] = useState('');
  const [modelRefresh, setModelRefresh] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useFocusTrap(dialog, true);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);
  const profile = settings.profiles.find(item => item.id === selected);
  const latest = useRef({ settings, selected, key });
  latest.current = { settings, selected, key };
  useEffect(() => {
    setModels([]);
    setModelNotice('');
    if (!profile || (!key.trim() && profile.provider !== 'custom')) { setLoadingModels(false); return; }
    const abort = new AbortController();
    setLoadingModels(true);
    const timer = setTimeout(() => {
      void listCloudModels({ profile: { ...profile }, apiKey: key.trim() }, abort.signal).then(items => {
        if (abort.signal.aborted) return;
        setModels(items);
        void save(true);
        setModelNotice(items.length ? `연결 확인 · 사용 가능한 모델 ${items.length}개` : '공급자가 반환한 모델이 없습니다. 모델 ID를 직접 입력할 수 있습니다.');
      }).catch(error => {
        if (!abort.signal.aborted) setModelNotice(`모델 목록 조회 실패: ${String(error)}`);
      }).finally(() => { if (!abort.signal.aborted) setLoadingModels(false); });
    }, 700);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [selected, profile?.baseUrl, profile?.provider, key, modelRefresh]);
  const update = (change: Partial<CloudProfile>) => setSettings(current => ({ ...current, profiles: current.profiles.map(item => item.id === selected ? { ...item, ...change } : item) }));
  const select = (id: string) => { if (selected) setCloudApiKey(selected, key); setSelected(id); setKey(getCloudApiKey(id)); setNotice(''); };
  async function save(automatic = false) {
    try {
      const current = latest.current;
      if (current.selected) setCloudApiKey(current.selected, current.key);
      saveCloudSettings(current.settings);
      await flushCloudSettings();
      setConfigured(configuredProviders());
      setNotice(automatic ? '연결 확인 후 API 키와 설정을 저장했습니다.' : '설정을 저장했습니다. 다음 요청부터 역할별 모델이 적용됩니다.');
      return true;
    } catch (error) { setNotice(`저장 실패: ${String(error)}`); return false; }
  }
  const test = async () => {
    if (!profile) return;
    const abort = new AbortController(); controller.current = abort; setTesting(true); setNotice('실제 생성 요청 중…');
    try {
      const result = await requestCloudCompletion({ profile: { ...profile }, apiKey: key }, [{ role: 'user', content: 'Reply with OK.' }], abort.signal);
      if (!await save(true)) return;
      setModelRefresh(value => value + 1);
      setNotice(`실제 응답 확인: ${String(result.message.content).slice(0, 180)}`);
    } catch (error) { setNotice(abort.signal.aborted ? '연결 테스트를 중지했습니다.' : String(error)); }
    finally { setTesting(false); controller.current = null; }
  };
  return <div className="cloud-ai-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="cloud-ai-dialog" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="cloud-ai-title">
      <header><div><h1 id="cloud-ai-title">Cloud AI setting</h1><p>AI JENA · Chat, Plan, 코딩 에이전트의 모델과 컨텍스트를 설정합니다.</p></div><button className="btn btn--ghost" onClick={onClose} aria-label="설정 닫기">닫기</button></header>
      <section><h2>역할별 AI 모델</h2><div className="cloud-ai-roles">{roles.map(([role, label]) => <label key={role}>{label}<select value={settings.roles[role]} onChange={event => setSettings(current => ({ ...current, roles: { ...current.roles, [role]: event.target.value } }))}><option value="local">로컬 · 앱에서 선택한 모델</option>{settings.profiles.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model}</option>)}</select></label>)}</div><p>Plan은 파일을 읽고 계획을 제시합니다. Agent는 도구 호출 지원 모델로 파일을 수정하고 승인받은 명령을 실행합니다.</p></section>
      <section><h2>공급자 연결 설정</h2><div className="cloud-ai-toolbar"><select aria-label="추가할 공급자" value={provider} onChange={event => setProvider(event.target.value as CloudProvider)}>{CLOUD_PROVIDERS.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select><button className="btn btn--ghost" onClick={() => { const item = settings.profiles.find(item => item.provider === provider && provider !== 'custom') || createCloudProfile(provider); if (selected) setCloudApiKey(selected, key); setSettings(current => ({ ...current, profiles: current.profiles.some(profile => profile.id === item.id) ? current.profiles : [...current.profiles, item] })); setSelected(item.id); setKey(getCloudApiKey(item.id)); setNotice('키와 모델을 입력하고 적용할 역할을 선택하세요.'); }}>연결 추가</button></div>
      <div role="group" aria-label="공급자별 API 키 발급"><p>API 키 발급·관리 페이지</p><div className="cloud-ai-toolbar">{apiKeyPages.map(item => {
        const isConfigured = configured.has(item.provider as CloudProvider);
        return <button type="button" className={`btn btn--ghost cloud-ai-key-link${isConfigured ? ' cloud-ai-key-link--configured' : ''}`} key={item.provider} title={`${item.name}${isConfigured ? ' · 연결 설정됨' : ''} API 키 페이지를 외부 브라우저에서 열기`} aria-description={isConfigured ? 'API 키가 저장된 연결입니다.' : '저장된 API 키가 없습니다.'} onClick={() => openApiKeyPage(item.url)}>{item.name} API 키 ↗</button>;
      })}</div><p>빛나는 테두리는 API 키가 저장된 공급자입니다.</p><p>브라우저에서 로그인해 키를 발급받은 뒤 아래 API key에 입력하세요. OpenAI 호환 공급자는 해당 서비스에서 키를 발급받으세요.</p></div>
      {settings.profiles.length > 0 && <label>편집할 연결<select value={selected} onChange={event => select(event.target.value)}>{settings.profiles.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>}
      {profile ? <fieldset disabled={testing}><div className="cloud-ai-fields">
        <label>연결 이름<input value={profile.name} onChange={event => update({ name: event.target.value })} /></label>
        <label>API Base URL<input value={profile.baseUrl} onChange={event => update({ baseUrl: event.target.value })} placeholder="https://…/v1" /></label>
        <label>API key · 로컬 JSON 저장<input type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder="API key 입력" /></label>
        <div><label>모델 ID<input value={profile.model} onChange={event => update({ model: event.target.value })} /></label>
          <select aria-label="연결 가능한 모델" value={models.includes(profile.model) ? profile.model : ''} disabled={loadingModels || !models.length} onChange={event => { if (event.target.value) update({ model: event.target.value }); }}>
            <option value="">{loadingModels ? '모델 목록 불러오는 중…' : '사용 가능한 모델 선택'}</option>
            {models.map(model => <option value={model} key={model}>{model}</option>)}
          </select>
        </div>
        <label>컨텍스트 한도 · tokens<input type="number" min="1024" step="1024" value={profile.contextTokens} onChange={event => update({ contextTokens: Number(event.target.value) })} /></label>
        <label>최대 출력 · tokens<input type="number" min="1" value={profile.maxOutputTokens} onChange={event => update({ maxOutputTokens: Number(event.target.value) })} /></label>
        <label>Temperature<input type="number" min="0" max="2" step="0.1" value={profile.temperature} onChange={event => update({ temperature: Number(event.target.value) })} /></label>
        <label>대기 한도 · 초<input type="number" min="10" max="600" value={profile.timeoutSeconds} onChange={event => update({ timeoutSeconds: Number(event.target.value) })} /></label>
      </div><div className="cloud-ai-toolbar"><button type="button" className="btn btn--ghost" disabled={loadingModels || (!key.trim() && profile.provider !== 'custom')} onClick={() => setModelRefresh(value => value + 1)}>연결·모델 목록 새로고침</button><span role="status" aria-live="polite">{loadingModels ? '모델 목록 불러오는 중…' : modelNotice}</span></div><p>API 키를 입력하면 해당 연결에서 제공하는 모델을 자동으로 불러옵니다. 모델별 채팅·도구 지원과 사용 권한·할당량은 실제 응답 테스트로 확인하세요.</p><p>컨텍스트는 입력·도구 정의·출력을 합친 한도입니다. 토큰 추정치가 한도를 넘으면 내용을 생략하지 않고 안내합니다. 공급자의 실제 모델 한도에 맞춰 입력하세요.</p><div className="cloud-ai-toolbar"><button className="btn btn--ghost" onClick={() => void test()}>실제 응답 테스트</button><button className="btn btn--ghost" onClick={() => { setCloudApiKey(selected, ''); setKey(''); latest.current.key = ''; void save(); }}>저장된 키 지우기</button><button className="btn btn--ghost" onClick={() => { setCloudApiKey(selected, ''); const remaining = settings.profiles.filter(item => item.id !== selected); const next = { profiles: remaining, roles: Object.fromEntries(Object.entries(settings.roles).map(([role, id]) => [role, id === selected ? 'local' : id])) as Record<CloudRole, string> }; setSettings(next); latest.current = { settings: next, selected: '', key: '' }; void save(); setSelected(remaining[0]?.id || ''); setKey(getCloudApiKey(remaining[0]?.id || '')); }}>연결 삭제</button></div></fieldset> : <p>AI Studio, Groq, EXAONE, OpenAI 또는 OpenAI 호환 연결을 추가하세요.</p>}
      </section>
      <p>{cloudStorageStatus()} 앱을 다시 열면 저장된 연결을 자동으로 불러옵니다. 연결 테스트는 실제 API 사용량을 소비합니다. 파일과 대화는 선택한 공급자에게 전송됩니다.</p>
      <p role="status" aria-live="polite">{notice}</p><footer>{testing && <button className="btn btn--ghost" onClick={() => controller.current?.abort()}>테스트 중지</button>}<button className="btn btn--primary" disabled={testing} onClick={() => void save()}>설정 저장·적용</button><button className="btn btn--ghost" onClick={onClose}>닫기</button></footer>
    </div>
  </div>;
}
