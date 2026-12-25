import React, { useEffect, useRef, useState } from 'react';
import { CLOUD_PROVIDERS, createCloudProfile, loadCloudSettings, saveCloudSettings, getCloudApiKey, setCloudApiKey, requestCloudCompletion, type CloudProfile, type CloudRole, type CloudProvider } from '../features/cloudAI/cloudAI';
import { useFocusTrap } from '../hooks/useFocusTrap';
import './CloudAISettings.css';

const roles: [CloudRole, string][] = [['chat', 'Chat · 컨텍스트 읽기·분석'], ['plan', 'Plan · 코드 분석·계획'], ['agent', 'Agent · 코딩·실행']];

export default function CloudAISettings({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState(loadCloudSettings);
  const [selected, setSelected] = useState(settings.profiles[0]?.id || '');
  const [provider, setProvider] = useState<CloudProvider>('aistudio');
  const [key, setKey] = useState(() => getCloudApiKey(selected));
  const [notice, setNotice] = useState('');
  const [testing, setTesting] = useState(false);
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
  const update = (change: Partial<CloudProfile>) => setSettings(current => ({ ...current, profiles: current.profiles.map(item => item.id === selected ? { ...item, ...change } : item) }));
  const select = (id: string) => { if (selected) setCloudApiKey(selected, key); setSelected(id); setKey(getCloudApiKey(id)); setNotice(''); };
  const save = () => {
    try { saveCloudSettings(settings); if (selected) setCloudApiKey(selected, key); setNotice('설정을 저장했습니다. 다음 요청부터 역할별 모델이 적용됩니다.'); return true; }
    catch (error) { setNotice(String(error)); return false; }
  };
  const test = async () => {
    if (!profile) return;
    const abort = new AbortController(); controller.current = abort; setTesting(true); setNotice('실제 생성 요청 중…');
    try {
      const result = await requestCloudCompletion({ profile: { ...profile }, apiKey: key }, [{ role: 'user', content: 'Reply with OK.' }], abort.signal);
      setNotice(`실제 응답 확인: ${String(result.message.content).slice(0, 180)}`);
    } catch (error) { setNotice(abort.signal.aborted ? '연결 테스트를 중지했습니다.' : String(error)); }
    finally { setTesting(false); controller.current = null; }
  };
  return <div className="cloud-ai-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="cloud-ai-dialog" ref={dialog} role="dialog" aria-modal="true" aria-labelledby="cloud-ai-title">
      <header><div><h1 id="cloud-ai-title">Cloud AI setting</h1><p>AI JENA · Chat, Plan, 코딩 에이전트의 모델과 컨텍스트를 설정합니다.</p></div><button className="btn btn--ghost" onClick={onClose} aria-label="설정 닫기">닫기</button></header>
      <section><h2>역할별 AI 모델</h2><div className="cloud-ai-roles">{roles.map(([role, label]) => <label key={role}>{label}<select value={settings.roles[role]} onChange={event => setSettings(current => ({ ...current, roles: { ...current.roles, [role]: event.target.value } }))}><option value="local">로컬 · 앱에서 선택한 모델</option>{settings.profiles.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model}</option>)}</select></label>)}</div><p>Plan은 파일을 읽고 계획을 제시합니다. Agent는 도구 호출 지원 모델로 파일을 수정하고 승인받은 명령을 실행합니다.</p></section>
      <section><h2>공급자 연결 설정</h2><div className="cloud-ai-toolbar"><select aria-label="추가할 공급자" value={provider} onChange={event => setProvider(event.target.value as CloudProvider)}>{CLOUD_PROVIDERS.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select><button className="btn btn--ghost" onClick={() => { const item = createCloudProfile(provider); if (selected) setCloudApiKey(selected, key); setSettings(current => ({ ...current, profiles: [...current.profiles, item] })); setSelected(item.id); setKey(''); setNotice('키와 모델을 입력하고 적용할 역할을 선택하세요.'); }}>연결 추가</button></div>
      {settings.profiles.length > 0 && <label>편집할 연결<select value={selected} onChange={event => select(event.target.value)}>{settings.profiles.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>}
      {profile ? <fieldset disabled={testing}><div className="cloud-ai-fields">
        <label>연결 이름<input value={profile.name} onChange={event => update({ name: event.target.value })} /></label>
        <label>API Base URL<input value={profile.baseUrl} onChange={event => update({ baseUrl: event.target.value })} placeholder="https://…/v1" /></label>
        <label>API key · 현재 앱 세션<input type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder="API key 입력" /></label>
        <label>모델 ID<input value={profile.model} onChange={event => update({ model: event.target.value })} /></label>
        <label>컨텍스트 한도 · tokens<input type="number" min="1024" step="1024" value={profile.contextTokens} onChange={event => update({ contextTokens: Number(event.target.value) })} /></label>
        <label>최대 출력 · tokens<input type="number" min="1" value={profile.maxOutputTokens} onChange={event => update({ maxOutputTokens: Number(event.target.value) })} /></label>
        <label>Temperature<input type="number" min="0" max="2" step="0.1" value={profile.temperature} onChange={event => update({ temperature: Number(event.target.value) })} /></label>
        <label>대기 한도 · 초<input type="number" min="10" max="600" value={profile.timeoutSeconds} onChange={event => update({ timeoutSeconds: Number(event.target.value) })} /></label>
      </div><p>컨텍스트는 입력·도구 정의·출력을 합친 한도입니다. 토큰 추정치가 한도를 넘으면 내용을 생략하지 않고 안내합니다. 공급자의 실제 모델 한도에 맞춰 입력하세요.</p><div className="cloud-ai-toolbar"><button className="btn btn--ghost" onClick={() => void test()}>실제 응답 테스트</button><button className="btn btn--ghost" onClick={() => { setCloudApiKey(selected, ''); setKey(''); }}>세션 키 지우기</button><button className="btn btn--ghost" onClick={() => { setCloudApiKey(selected, ''); const remaining = settings.profiles.filter(item => item.id !== selected); setSettings(current => ({ profiles: remaining, roles: Object.fromEntries(Object.entries(current.roles).map(([role, id]) => [role, id === selected ? 'local' : id])) as Record<CloudRole, string> })); setSelected(remaining[0]?.id || ''); setKey(getCloudApiKey(remaining[0]?.id || '')); }}>연결 삭제</button></div></fieldset> : <p>AI Studio, Groq, EXAONE, OpenAI 또는 OpenAI 호환 연결을 추가하세요.</p>}
      </section>
      <p>API 키는 디스크에 저장하지 않습니다. 앱을 다시 열면 다시 입력하세요. 연결 테스트는 실제 API 사용량을 소비합니다. 파일과 대화는 선택한 공급자에게 전송됩니다.</p>
      <p role="status" aria-live="polite">{notice}</p><footer>{testing && <button className="btn btn--ghost" onClick={() => controller.current?.abort()}>테스트 중지</button>}<button className="btn btn--primary" disabled={testing} onClick={() => save()}>설정 저장·적용</button><button className="btn btn--ghost" onClick={onClose}>닫기</button></footer>
    </div>
  </div>;
}
