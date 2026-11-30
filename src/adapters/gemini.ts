import type { ExtractionWarning } from '../shared/types';
import { BasePlatformAdapter, type ExtractedRawMessage } from './base-adapter';

export class GeminiAdapter extends BasePlatformAdapter {
  readonly id = 'gemini' as const;
  readonly name = 'Google Gemini';

  canHandle(_doc: Document, url: string): boolean {
    try {
      const host = new URL(url).hostname;
      return host === 'gemini.google.com';
    } catch {
      return false;
    }
  }

  override getConversationTitle(doc: Document): string {
    const titleEl = this.queryFirst(doc, [
      '[data-test-id="conversation-title"]',
      '.conversation-title',
      'h1.title',
    ]);
    return titleEl?.textContent?.trim() || super.getConversationTitle(doc);
  }

  protected findRawMessages(doc: Document): {
    messages: ExtractedRawMessage[];
    isComplete: boolean;
    warnings: ExtractionWarning[];
  } {
    const warnings: ExtractionWarning[] = [];
    const messages: ExtractedRawMessage[] = [];

    // Gemini uses custom web components: user-query & model-response
    const turns = this.queryAllFirstMatching(doc, [
      'user-query, model-response',
      '.conversation-container .user-query-container, .conversation-container .model-response-container',
      '[data-message-author-role]',
    ]);

    for (const node of turns) {
      const tag = node.tagName.toLowerCase();
      const isUser =
        tag === 'user-query' ||
        node.classList.contains('user-query-container') ||
        node.getAttribute('data-message-author-role') === 'user';

      const contentEl = isUser
        ? this.queryFirst(node, ['.query-text', '.user-query-text', 'p']) || node
        : this.queryFirst(node, ['message-content', '.model-response-text', '.markdown']) || node;

      messages.push({
        role: isUser ? 'user' : 'assistant',
        contentEl,
      });
    }

    return { messages, isComplete: true, warnings };
  }
}
