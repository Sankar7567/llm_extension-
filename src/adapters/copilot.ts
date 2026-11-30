import type { ExtractionWarning } from '../shared/types';
import { BasePlatformAdapter, type ExtractedRawMessage } from './base-adapter';

export class CopilotAdapter extends BasePlatformAdapter {
  readonly id = 'copilot' as const;
  readonly name = 'Microsoft Copilot';

  canHandle(_doc: Document, url: string): boolean {
    try {
      const host = new URL(url).hostname;
      return host === 'copilot.microsoft.com';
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
      '[data-content="user-message"], [data-content="ai-message"]',
      '[data-testid="user-message"], [data-testid="ai-message"]',
      'cib-message-group',
    ]);

    for (const node of nodes) {
      const contentAttr = node.getAttribute('data-content') || node.getAttribute('data-testid') || '';
      const isUser = contentAttr.includes('user') || node.getAttribute('source') === 'user';
      const contentEl =
        this.queryFirst(node, ['.ac-textBlock', '[class*="markdown"]', '.prose']) || node;

      messages.push({
        role: isUser ? 'user' : 'assistant',
        contentEl,
      });
    }

    return { messages, isComplete: true, warnings };
  }
}
