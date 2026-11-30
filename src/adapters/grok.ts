import type { ExtractionWarning } from '../shared/types';
import { BasePlatformAdapter, type ExtractedRawMessage } from './base-adapter';

export class GrokAdapter extends BasePlatformAdapter {
  readonly id = 'grok' as const;
  readonly name = 'Grok';

  canHandle(_doc: Document, url: string): boolean {
    try {
      const { hostname, pathname } = new URL(url);
      return hostname === 'grok.com' || (hostname === 'x.com' && pathname.startsWith('/i/grok'));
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
      '[data-message-author-role], [data-testid^="message-"]',
      '[class*="MessageBubble"], [class*="user-query"], [class*="ai-response"]',
    ]);

    for (const node of nodes) {
      const roleAttr = node.getAttribute('data-message-author-role') || node.getAttribute('data-testid') || '';
      const cls = node.className || '';
      const isUser =
        roleAttr === 'user' ||
        roleAttr.includes('user') ||
        cls.includes('user-query') ||
        cls.includes('human');

      const contentEl = this.queryFirst(node, ['.prose', '[class*="markdown"]', '[class*="message-text"]']) || node;
      messages.push({ role: isUser ? 'user' : 'assistant', contentEl });
    }

    return { messages, isComplete: true, warnings };
  }
}
