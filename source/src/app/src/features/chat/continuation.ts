export interface ContinuationMessage {
  role: 'user' | 'assistant';
  content: string;
  isError?: boolean;
  isContinuation?: boolean;
  completionWarning?: string;
  stats?: { finishReason?: string | null };
}

export function isGenerationLimit(message: string): boolean {
  return /max length reached|context.{0,40}(exceed|full|limit)|exceed.{0,40}context|prompt.{0,40}too long|finish_reason=length|generation time limit|생성 시간 제한/i.test(message);
}

export function isInterruptedResponse(message: string): boolean {
  return isGenerationLimit(message) || /ended before \[DONE\]|response may be incomplete|network|fetch|terminated|connection|stream|timeout|timed out/i.test(message);
}

export function continuationFor(messages: ContinuationMessage[], manual = false): string | null {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'assistant'
    || (!manual && last.stats?.finishReason !== 'length' && !isInterruptedResponse(last.completionWarning || (last.isError ? last.content : '')))) return null;
  const question = [...messages].reverse().find(message => message.role === 'user'
    && !message.isContinuation && !message.content.startsWith('[이어쓰기 요청]'));
  const partial = !last.isError && last.content.trim() ? last.content : '';
  const questionIndex = question ? messages.indexOf(question) : -1;
  const previous = partial || [...messages.slice(questionIndex + 1, -1)].reverse().find(message => message.role === 'assistant' && !message.isError)?.content || '';
  return [
    '[이어쓰기 요청]',
    '아래 원래 요청과 직전 답변 끝부분을 참고해 미완성 내용을 같은 언어로 이어서 작성하세요. 이미 설명한 내용은 반복하지 마세요. 답변이 아직 없으면 원래 요청에 답하세요. 도구 작업을 다시 실행하거나 완료하지 않은 작업을 성공했다고 말하지 마세요.',
    `원래 요청${(question?.content.length || 0) > 4000 ? ' (일부)' : ''}:\n${question?.content.slice(0, 4000) || '(직전 대화 참고)'}`,
    previous ? `직전 답변 끝부분${previous.length > 4000 ? ' (일부)' : ''}:\n${previous.slice(-4000)}` : '',
    '최근 요청과 답변 일부만 전달되므로 필요한 정보가 없으면 추측하지 말고 알려 주세요.',
  ].filter(Boolean).join('\n\n');
}
