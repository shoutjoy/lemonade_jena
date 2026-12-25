import { conversationFilename, conversationMarkdown, type ExportConversation } from './conversationExport';

export interface MarkdownExportRef { filename: string; messageCount: number }

export function isMarkdownExportRequest(text: string): boolean {
  const value = text.trim();
  if (/^\/export(?:\s+md)?$/i.test(value)) return true;
  if (/readme|프로젝트|프로그램|개발|\bproject\b|\bprogram\b|\bzip\b/i.test(value)) return false;
  const format = /(?:\.md\b|\bmd\s*파일|마크다운|markdown)/i.test(value);
  const action = /만들어|만들어줘|만들어주|만들어\s*달라|저장해|저장하|내보내|내보내기|제공해|제공하|다운로드|export|save|download|create|generate/i.test(value);
  const question = /가능|방법|어떻게|기능|구현|코드|예제|can\s+i\b|how\s+(?:to|do)|implement/i.test(value);
  const negative = /하지\s*마|말아|말고|don't|do\s+not/i.test(value);
  return format && action && !question && !negative;
}

export function requestedMarkdownFilename(text: string, title: string): string {
  const quoted = /["'`“‘]([^"'`”’\r\n]+\.md)["'`”’]/i.exec(text)?.[1];
  const plain = /(?:^|\s)([^\s<>:"/\\|?*]+\.md)\b/i.exec(text)?.[1];
  return conversationFilename(quoted || plain || title);
}

export function parseMarkdownExportRef(value: unknown): MarkdownExportRef | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const ref = value as MarkdownExportRef;
  if (typeof ref.filename !== 'string' || !Number.isSafeInteger(ref.messageCount) || ref.messageCount < 1) return undefined;
  return { filename: conversationFilename(ref.filename), messageCount: ref.messageCount };
}

export function markdownExportContent(conversation: ExportConversation, ref: MarkdownExportRef): string {
  return conversationMarkdown({ ...conversation, messages: conversation.messages.slice(0, ref.messageCount) });
}
