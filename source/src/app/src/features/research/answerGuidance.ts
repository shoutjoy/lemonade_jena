import type { ChatMessage } from '../../api';
import { RESEARCH_ANSWER_GUIDANCE } from './search';

export function withResearchAnswerGuidance(messages: ChatMessage[]): ChatMessage[] {
  const text = (message: ChatMessage) => typeof message.content === 'string' ? message.content
    : (message.content || []).filter(part => part.type === 'text').map(part => 'text' in part ? part.text : '').join('\n');
  if (!messages.some(message => message.role === 'user' && text(message).includes('[검색 참고자료'))) return messages;
  let index = messages.length - 1;
  while (index >= 0 && messages[index].role !== 'user') index--;
  if (index < 0 || text(messages[index]).includes(RESEARCH_ANSWER_GUIDANCE)) return messages;
  const message = messages[index];
  const guidance = `\n\n[답변 작성 지침]\n${RESEARCH_ANSWER_GUIDANCE}`;
  const content = typeof message.content === 'string' ? message.content + guidance
    : [...(message.content || []), { type: 'text' as const, text: guidance }];
  return messages.map((item, i) => i === index ? { ...message, content } : item);
}
