import React, { useEffect, useState } from 'react';
import { CLOUD_PROVIDERS, getCloudApiKey, listCloudModels, loadCloudSettings, saveCloudSettings, type CloudProfile, type CloudSettings } from '../features/cloudAI/cloudAI';
import '../styles/chat-provider-picker.css';

export default function ChatProviderPicker({ settings, profile, disabled, onProviderChange }: {
  settings: CloudSettings;
  profile?: CloudProfile;
  disabled: boolean;
  onProviderChange: (id: string) => void;
}) {
  const [models, setModels] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const apiKey = profile ? getCloudApiKey(profile.id) : '';
  useEffect(() => {
    const controller = new AbortController();
    setModels([]);
    setError('');
    setLoading(Boolean(profile));
    if (profile) {
      listCloudModels({ profile, apiKey }, controller.signal).then(result => {
        if (!controller.signal.aborted) setModels(result);
      }).catch(() => {
        if (!controller.signal.aborted) setError('모델 목록을 불러오지 못했습니다. 저장된 모델을 사용합니다.');
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    }
    return () => controller.abort();
  }, [profile?.id, profile?.provider, profile?.baseUrl, apiKey]);

  const selectModel = (model: string) => {
    if (!profile || disabled || loading) return;
    const current = loadCloudSettings();
    saveCloudSettings({ ...current, profiles: current.profiles.map(item => item.id === profile.id ? { ...item, model } : item) });
  };
  return <>
    <label className="composer__provider-field">
      <span className="composer__model-label">AI 공급자</span>
      <select aria-label="AI 공급자" value={profile?.id || 'local'} disabled={disabled} onChange={event => onProviderChange(event.target.value)}>
        <option value="local">로컬 · Lemonade</option>
        {settings.profiles.map(item => {
          const provider = CLOUD_PROVIDERS.find(candidate => candidate.id === item.provider)?.name || item.provider;
          return <option key={item.id} value={item.id}>{item.name === provider ? provider : `${provider} · ${item.name}`}{settings.profiles.filter(candidate => candidate.provider === item.provider).length > 1 ? ` · ${item.model} · ${item.id.slice(0, 6)}` : ''}</option>;
        })}
      </select>
    </label>
    {profile && <div className="composer__cloud-model-field">
      <label className="composer__provider-field">
        <span className="composer__model-label">모델</span>
        <select aria-label="모델" value={profile.model} disabled={disabled || loading} aria-busy={loading} onChange={event => selectModel(event.target.value)}>
          {[...new Set([profile.model, ...models])].map(model => <option key={model} value={model}>{model}</option>)}
        </select>
      </label>
      {loading && <small role="status">모델 목록 불러오는 중…</small>}
      {error && <small role="status">{error}</small>}
    </div>}
  </>;
}
