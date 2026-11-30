import type { ExtractionWarning } from '../shared/types';
import { BasePlatformAdapter, type ExtractedRawMessage } from './base-adapter';

export class MistralAdapter extends BasePlatformAdapter {
  readonly id = 'mistral' as const;
  readonly name = 'Mistral Le Chat';

  canHandle(_doc: Document, url: string): boolean {
    try {
      const host = new URL(url).hostname;
      return host === 'chat.mistral.ai';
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
      '[data-message-role], [data-testid*="message"]',
      '[class*="UserMessage"], [class*="AssistantMessage"]',
      '.message-wrapper',
    ]);

    for (const node of nodes) {
      const roleAttr = node.getAttribute('data-message-role') || '';
      const cls = node.className || '';
      const isUser =
        roleAttr === 'user' ||
        cls.includes('UserMessage') ||
        cls.includes('user-message');

      const contentEl = this.queryFirst(node, ['.prose', '[class*="markdown"]', '.message-content']) || node;
      messages.push({ role: isUser ? 'user' : 'assistant', contentEl });
    }

    return { messages, isComplete: true, warnings };
  }
}
