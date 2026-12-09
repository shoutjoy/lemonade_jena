export interface ExportMessage {
  role: 'user' | 'assistant';
  content: string;
  model?: { name: string } | null;
  images?: readonly string[];
  generatedImages?: readonly string[];
  audioName?: string;
  videoName?: string;
  model3dName?: string;
}

export interface ExportConversation {
  title: string;
  model?: { name: string } | null;
  updatedAt: number;
  messages: readonly ExportMessage[];
}

function singleLine(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').trim();
}

export function conversationMarkdown(conversation: ExportConversation): string {
  const title = singleLine(conversation.title) || 'Conversation';
  const metadata = [conversation.model?.name ? `Model: ${singleLine(conversation.model.name)}` : ''];
  if (Number.isFinite(conversation.updatedAt)) {
    metadata.push(`Updated: ${new Date(conversation.updatedAt).toISOString()}`);
  }
  const messages = conversation.messages.map(message => {
    const author = message.role === 'user' ? 'User' : 'Assistant';
    const model = message.role === 'assistant' && message.model?.name
      ? ` (${singleLine(message.model.name)})` : '';
    const attachments: string[] = [];
    const imageCount = (message.images?.length || 0) + (message.generatedImages?.length || 0);
    if (imageCount) attachments.push(`[Images: ${imageCount}; media files are not included]`);
    for (const name of [message.audioName, message.videoName, message.model3dName]) {
      if (name) attachments.push(`[Attachment: ${singleLine(name)}; media file is not included]`);
    }
    return `## ${author}${model}\n\n${message.content}${attachments.length ? `\n\n${attachments.join('\n')}` : ''}`;
  });
  return [`# ${title}`, metadata.filter(Boolean).join('\n\n'), ...messages].filter(Boolean).join('\n\n---\n\n') + '\n';
}

export function conversationFilename(title: string): string {
  let stem = singleLine(title).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\.md$/i, '').slice(0, 100).replace(/[. ]+$/g, '');
  if (!stem) stem = 'conversation';
  if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(stem)) stem = `_${stem}`;
  return `${stem}.md`;
}
