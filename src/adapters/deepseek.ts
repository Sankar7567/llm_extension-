import type { ExtractionWarning } from '../shared/types';
import { BasePlatformAdapter, type ExtractedRawMessage } from './base-adapter';

export class DeepSeekAdapter extends BasePlatformAdapter {
  readonly id = 'deepseek' as const;
  readonly name = 'DeepSeek';

  canHandle(_doc: Document, url: string): boolean {
    try {
      const host = new URL(url).hostname;
      return host === 'chat.deepseek.com';
    } catch {
      return false;
    }
  }

  protected findRawMessages(doc: Document): {
    messages: ExtractedRawMessage[];
    isComplete: boolean;
    warnings: ExtractionWarning[];
  } {
    const warnings: ExtractionWarning[] = [];
    const messages: ExtractedRawMessage[] = [];

    const nodes = this.queryAllFirstMatching(doc, [
      '[class*="user-message"], [class*="chat-message-content"]',
      '[data-role="user"], [data-role="assistant"]',
    ]);

    for (const node of nodes) {
      const dataRole = node.getAttribute('data-role');
      const cls = node.className || '';
      const isUser =
        dataRole === 'user' ||
        cls.includes('user-message') ||
        cls.includes('human-message') ||
        Boolean(node.closest('[data-role="user"]'));
      const contentEl = this.queryFirst(node, ['[class*="markdown"]', '.md-block', '.message-content']) || node;
      messages.push({ role: isUser ? 'user' : 'assistant', contentEl });
    }

    return { messages, isComplete: true, warnings };
  }
}
