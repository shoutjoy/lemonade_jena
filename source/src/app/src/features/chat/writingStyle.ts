import type { ChatMessage } from '../../api';
import { storageKey } from '../../storage';

export type WritingStyle = 'polite' | 'academic';

const instructions: Record<WritingStyle, string> = {
  polite: '한국어 답변의 설명문은 정중한 존댓말(합니다/입니다/해요)로 작성하세요.',
  academic: '한국어 답변의 설명문은 학술적인 평서체로 작성하세요. 문장을 ~이다, ~한다, ~된다 등으로 끝내고 존댓말(합니다/입니다/해요)을 섞지 마세요.',
};

export function loadWritingStyle(): WritingStyle {
  try { return localStorage.getItem(storageKey('chat_writing_style')) === 'polite' ? 'polite' : 'academic'; }
  catch { return 'academic'; }
}

export function saveWritingStyle(style: WritingStyle): void {
  try { localStorage.setItem(storageKey('chat_writing_style'), style); } catch {}
}

export function withWritingStyle(messages: ChatMessage[], style: WritingStyle): ChatMessage[] {
  if (!messages.length) return messages;
  const guidance = `[답변 문체]\n${instructions[style]} 제목, 소제목, 목록, 본문에 장식용 이모지나 그림 아이콘(예: 💻, 📌, ✅)을 생성하지 마세요. 일반 텍스트와 Markdown으로 구성하세요. 인용문, 코드, 수식, 고유명사는 원래 형태를 유지하세요. 사용자가 특정 문체나 다른 언어 또는 이모지 자체를 명시적으로 요청하면 그 요청을 우선하세요.`;
  const first = messages[0];
  if (first.role !== 'system') return [{ role: 'system', content: guidance }, ...messages];
  const content = typeof first.content === 'string' ? `${first.content}\n\n${guidance}`
    : [...(first.content || []), { type: 'text' as const, text: guidance }];
  return [{ ...first, content }, ...messages.slice(1)];
}
