import type { ExtractionWarning, MessageRole } from '../shared/types';
import { BasePlatformAdapter, type ExtractedRawMessage } from './base-adapter';

export class ClaudeAdapter extends BasePlatformAdapter {
  readonly id = 'claude' as const;
  readonly name = 'Claude';

  canHandle(_doc: Document, url: string): boolean {
    try {
      const host = new URL(url).hostname;
      return host === 'claude.ai' || host.endsWith('.claude.ai');
    } catch {
      return false;
    }
  }

  override getConversationTitle(doc: Document): string {
    const headerTitle = this.queryFirst(doc, ['[data-testid="chat-title-button"]', 'header button span', 'header h1']);
    const text = headerTitle?.textContent?.trim();
    if (text && text !== 'Claude') return text;
    return super.getConversationTitle(doc);
  }

  protected findRawMessages(doc: Document): {
    messages: ExtractedRawMessage[];
    isComplete: boolean;
    warnings: ExtractionWarning[];
  } {
    const warnings: ExtractionWarning[] = [];
    const messages: ExtractedRawMessage[] = [];

    const nodes = this.queryAllFirstMatching(doc, [
      '[data-testid="user-message"], [data-testid="assistant-message"], .font-claude-message',
      '[data-is-streaming]',
      'main [class*="message-content"]',
    ]);

    for (const node of nodes) {
      const testId = node.getAttribute('data-testid') || '';
      const isUser =
        testId === 'user-message' ||
        Boolean(node.closest('[data-testid="user-message"]')) ||
        node.classList.contains('font-user-message');

      const role: MessageRole = isUser ? 'user' : 'assistant';
      const contentEl =
        this.queryFirst(node, ['.prose', '[class*="markdown"]', '.whitespace-pre-wrap']) || node;

      messages.push({
        role,
        contentEl,
      });
    }

    return { messages, isComplete: true, warnings };
  }
}
