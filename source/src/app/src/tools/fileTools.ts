import type { ChatToolRuntime } from '../hooks/useChatStreaming';
import { validateFiles } from '../features/chatHistory/generatedFiles';

export function buildFileRuntime(conversationMarkdown: string): ChatToolRuntime {
  return {
    systemPrompt: 'You can create downloadable files with create_download. For programming requests, create all complete project files together in one call; the UI provides a ZIP download and individual files. Use relative filenames such as src/main.py. Do not claim files were saved to disk: the user must click a download button. Use export_chat_history when asked to save this conversation. Never invent sandbox/download URLs. If tools are unavailable, provide complete fenced code blocks with filename=path; the UI provides download buttons.',
    tools: [
      { type: 'function', function: { name: 'create_download', description: 'Create UTF-8 text files (.py, .md, etc.) for download together as ZIP or individually. Does not execute code or write to disk. Maximum 100 files and 5MB total.', parameters: { type: 'object', properties: { files: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', properties: { name: { type: 'string' }, content: { type: 'string' } }, required: ['name', 'content'], additionalProperties: false } } }, required: ['files'], additionalProperties: false } } },
      { type: 'function', function: { name: 'export_chat_history', description: 'Prepare the current conversation as a downloadable Markdown file.', parameters: { type: 'object', properties: {}, additionalProperties: false } } },
    ],
    execute: async call => {
      try {
        const files = validateFiles(call.function.name === 'export_chat_history' ? [{ name: 'conversation.md', content: conversationMarkdown }]
          : call.function.name === 'create_download' ? JSON.parse(call.function.arguments).files : null);
        return { tool_call_id: call.id, role: 'tool', content: JSON.stringify({ status: 'ready', files: files.map(file => file.name), instruction: 'Download buttons are displayed below this answer.' }), displayResult: `${files.length}개 다운로드 파일 준비 완료`, generatedFiles: files };
      } catch (error) {
        return { tool_call_id: call.id, role: 'tool', content: JSON.stringify({ error: String(error) }), error: true };
      }
    },
  };
}
