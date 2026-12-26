import { WrappedTextarea } from './WordWrap';
import React, { useEffect, useRef, useState } from 'react';
import { BROWSER_SKILL, FOCUSED_CODE_SKILL, FILE_GENERATION_SKILL, loadSkills, parseSkill, persistSkills, SKILLS_CHANGED, type InstalledSkill } from '../features/extensions/skills';

export default function SkillsPanel() {
  const [skills, setSkills] = useState(loadSkills);
  const [draft, setDraft] = useState('');
  const [name, setName] = useState('My skill');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { const update = () => setSkills(loadSkills()); window.addEventListener(SKILLS_CHANGED, update); return () => window.removeEventListener(SKILLS_CHANGED, update); }, []);
  const save = (next: InstalledSkill[]) => { try { persistSkills(next); setNotice('스킬 설정을 저장했습니다. 다음 채팅 요청부터 적용됩니다.'); return true; } catch (error) { setNotice(String(error)); return false; } };
  const add = (text: string, fallback: string, id?: string) => {
    try {
      const parsed = parseSkill(text, fallback);
      const skill = { ...parsed, name: name.trim().slice(0, 100) || parsed.name, id: id || crypto.randomUUID(), enabled: id ? skills.find(item => item.id === id)?.enabled ?? true : true };
      if (save([...skills.filter(item => item.id !== skill.id), skill])) { setDraft(''); setEditingId(null); }
    } catch (error) { setNotice(String(error)); }
  };
  return <section className="mcp-panel__card" aria-label="스킬 관리">
    <h3>스킬 추가·관리</h3>
    <p>SKILL.md의 작업 지침을 이 앱에 추가합니다. 활성 스킬은 다음 채팅 요청에 적용됩니다. 브라우저 조작에는 별도로 연결한 MCP 도구가 필요합니다.</p>
    <div className="extensions-actions">
      <button type="button" className="btn btn--ghost" onClick={() => inputRef.current?.click()}>SKILL.md 가져오기</button>
      <button type="button" className="btn btn--ghost" onClick={() => { setName('browser-workflow'); setDraft(BROWSER_SKILL); setEditingId(null); }}>브라우저 스킬 추가</button>
      <button type="button" className="btn btn--ghost" onClick={() => { setName('focused-code-edit'); setDraft(FOCUSED_CODE_SKILL); setEditingId(null); }}>관련 코드 찾아 수정 스킬 추가</button>
      <button type="button" className="btn btn--ghost" onClick={() => { setName('accurate-file-generation'); setDraft(FILE_GENERATION_SKILL); setEditingId(null); }}>정확한 파일 생성 스킬 추가</button>
      <button type="button" className="btn btn--ghost" onClick={() => { setName('My skill'); setDraft('# My skill\n\n'); setEditingId(null); }}>새 스킬 작성</button>
      <input ref={inputRef} type="file" accept=".md,.txt,text/markdown,text/plain" hidden onChange={event => {
        const file = event.target.files?.[0]; event.target.value = '';
        if (!file) return;
        if (file.size > 128 * 1024) { setNotice('스킬 문서는 최대 128KB입니다.'); return; }
        void file.text().then(text => { const parsed = parseSkill(text, file.name); setName(parsed.name); setDraft(text); setEditingId(null); setNotice('내용을 확인하고 스킬 저장을 누르세요.'); }).catch(error => setNotice(String(error)));
      }} />
    </div>
    {draft && <div className="extensions-editor">
      <label>스킬 이름<input value={name} onChange={event => setName(event.target.value)} /></label>
      <WrappedTextarea aria-label="스킬 문서" value={draft} spellCheck={false} onChange={event => setDraft(event.target.value)} />
      <button type="button" className="btn btn--primary" onClick={() => add(draft, name, editingId || undefined)}>스킬 저장</button>
      <button type="button" className="btn btn--ghost" onClick={() => { setDraft(''); setEditingId(null); }}>닫기</button>
    </div>}
    {skills.length === 0 ? <p>추가된 스킬이 없습니다.</p> : <ul className="extensions-skills">
      {skills.map(skill => <li key={skill.id}>
        <label><input type="checkbox" checked={skill.enabled} onChange={event => save(skills.map(item => item.id === skill.id ? { ...item, enabled: event.target.checked } : item))} />{skill.name}</label>
        {skill.description && <p>{skill.description}</p>}
        <button type="button" className="btn btn--ghost" onClick={() => { setName(skill.name); setDraft(skill.content); setEditingId(skill.id); }}>스킬 열기·수정</button>
        <button type="button" className="btn btn--ghost" onClick={() => { if (window.confirm(`${skill.name} 스킬을 삭제할까요?`)) save(skills.filter(item => item.id !== skill.id)); }}>스킬 삭제</button>
      </li>)}
    </ul>}
    <p role="status">{notice}</p>
  </section>;
}
