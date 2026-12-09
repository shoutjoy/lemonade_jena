interface ContextMessage {
  role: 'user' | 'assistant';
  content: string;
  startsNewContext?: boolean;
  isContinuation?: boolean;
}

export function isFollowUpRequest(text: string): boolean {
  const prompt = text.trim();
  if (/^(?:새(?:로운)?\s*질문|다른\s*질문|새\s*주제|별개(?:의)?\s*질문|new\s*(?:question|topic))\s*[:：.!?\n]/i.test(prompt)) return false;
  return /이어서|이어\s*(써|쓰|작성|설명|답)|계속\s*(해|하|써|쓰|작성|설명)|(?:방금|직전|이전|앞서|위의?|그)\s*(답변|응답|설명|내용|결과|질문|대화|자료|코드)|그것|이것|그거|이거|해당\s*(내용|결과|답변)|더\s*(자세|설명|알려)|다시\s*(설명|작성|정리|써)|예시도|예를\s*들어|\b(continue|follow[ -]?up|previous|above|that answer|this answer|more detail|elaborate)\b/i.test(prompt)
    || /^(네|예|응|좋아|그래|해줘|진행해|계속|왜|어떻게|yes|no|why|how|go on)[.!?\s]*$/i.test(prompt)
    || /^(?:좀\s*)?(?:요약|정리|번역|표로\s*정리|자세히\s*설명)(?:해\s*줘|해주세요|해\s*주세요|해봐|해|해줘요)[.!?\s]*$/.test(prompt);
}

export function removeQuestionTurn<T extends ContextMessage>(messages: T[], index: number): T[] {
  if (messages[index]?.role !== 'user') return messages;
  let end = index + 1;
  while (end < messages.length && (messages[end].role !== 'user' || messages[end].isContinuation)) end++;
  return [...messages.slice(0, index), ...messages.slice(end).map((message, offset) =>
    offset === 0 ? { ...message, startsNewContext: true } : message)];
}

export function requestHistory<T extends ContextMessage>(prior: T[], current: ContextMessage): T[] {
  if (current.startsNewContext || current.isContinuation) return [];
  let start = 0;
  for (let index = 0; index < prior.length; index++) {
    if (prior[index].role === 'user' && (prior[index].startsNewContext || prior[index].isContinuation)) start = index;
  }
  return prior.slice(start);
}
