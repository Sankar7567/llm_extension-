import type { ExtractionWarning, MessageRole } from '../shared/types';
import { BasePlatformAdapter, type ExtractedRawMessage } from './base-adapter';

export class ChatGPTAdapter extends BasePlatformAdapter {
  readonly id = 'chatgpt' as const;
  readonly name = 'ChatGPT';

  canHandle(doc: Document, url: string): boolean {
    try {
      const host = new URL(url).hostname;
      if (host === 'chatgpt.com' || host === 'chat.openai.com') return true;
      if (host) return false;
    } catch {
      // ignore
    }
    return Boolean(doc.querySelector('[data-message-author-role]'));
  }

  override getConversationTitle(doc: Document): string {
    const navActive = this.queryFirst(doc, ['nav a[aria-current="page"]', 'header h1', 'title']);
    const title = navActive?.textContent?.trim() || super.getConversationTitle(doc);
    return title === 'ChatGPT' ? 'ChatGPT Conversation' : title;
  }

  protected findRawMessages(doc: Document): {
    messages: ExtractedRawMessage[];
    isComplete: boolean;
    warnings: ExtractionWarning[];
  } {
    const warnings: ExtractionWarning[] = [];
    const messages: ExtractedRawMessage[] = [];

    // Strategy 1: data-message-author-role attributes (stable semantic attribute)
    let nodes = this.queryAllFirstMatching(doc, [
      '[data-message-author-role]',
      'article[data-testid^="conversation-turn-"]',
      'main [data-testid*="conversation-turn"]',
    ]);

    for (const node of nodes) {
      const roleAttr =
        node.getAttribute('data-message-author-role') ||
        node.querySelector('[data-message-author-role]')?.getAttribute('data-message-author-role');

      let role: MessageRole = 'assistant';
      if (roleAttr === 'user') role = 'user';
      else if (roleAttr === 'system') role = 'system';
      else if (roleAttr === 'tool') role = 'tool';
      else if (node.querySelector('[data-testid="user-message"]')) role = 'user';

      const contentEl =
        this.queryFirst(node, [
          '.markdown',
          '[data-message-content]',
          '.whitespace-pre-wrap',
          '[class*="prose"]',
        ]) || node;

      const timeEl = node.querySelector('time');
      messages.push({
        id: node.getAttribute('data-message-id') || undefined,
        role,
        contentEl,
        timestamp: timeEl?.getAttribute('datetime') || undefined,
      });
    }

    const isVirtualized = Boolean(doc.querySelector('[data-testid="virtual-scroll-container"]'));
    if (isVirtualized) {
      warnings.push({
        code: 'VIRTUALIZED_LIST',
        message: 'ChatGPT may virtualize off-screen messages; verify message count in preview.',
      });
    }

    return { messages, isComplete: !isVirtualized, warnings };
  }
}
