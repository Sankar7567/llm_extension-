import { createUniversalConversation } from '../core/conversation-model';
import { normalizeElementToBlocks } from '../core/normalizer';
import type { ProgressManager } from '../core/progress-manager';
import type {
  ConversationMessage,
  ExtractionWarning,
  MessageRole,
  UniversalConversation,
} from '../shared/types';
import { generateId } from '../shared/utilities';
import type { PlatformAdapter } from './base-adapter';

/** Fallback adapter for any page with AI chat-like structure */
export class GenericAdapter implements PlatformAdapter {
  readonly id = 'generic' as const;
  readonly name = 'AI Chat';

  canHandle(_doc: Document, _url: string): boolean {
    return true; // last resort
  }

  getConversationTitle(doc: Document): string {
    const h1 = doc.querySelector('h1');
    if (h1?.textContent?.trim()) return h1.textContent.trim();
    const title = doc.title?.replace(/ [-|] .*$/, '').trim();
    return title || 'AI Chat Conversation';
  }

  getMessageCountHint(doc: Document): number {
    const nodes = this.findMessageNodes(doc);
    return nodes.length;
  }

  private findMessageNodes(doc: Document): HTMLElement[] {
    const strategies = [
      '[role="article"]',
      '[data-message-author-role]',
      '[class*="message-row"]:not([class*="system"])',
      '[class*="chat-message"]',
      '[class*="MessageItem"]',
      '[class*="ConversationItem"]',
      'main article',
    ];
    for (const sel of strategies) {
      const nodes = Array.from(doc.querySelectorAll(sel)).filter(
        (el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.textContent?.trim())
      );
      if (nodes.length >= 2) return nodes;
    }
    return [];
  }

  async loadMoreHistory(_doc: Document, _progress?: ProgressManager): Promise<void> {
    // Generic: scroll to top once
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await new Promise((r) => setTimeout(r, 400));
  }

  async extract(doc: Document, url: string, progress?: ProgressManager): Promise<UniversalConversation> {
    const warnings: ExtractionWarning[] = [
      {
        code: 'FALLBACK_ADAPTER',
        message:
          'Using generic extraction. Message role detection may be inaccurate. Review the preview before exporting.',
      },
    ];

    progress?.throwIfCancelled();
    const nodes = this.findMessageNodes(doc);

    if (nodes.length === 0) {
      // Last resort: grab the main text content area
      const main = doc.querySelector('main') as HTMLElement | null;
      if (main) nodes.push(main);
    }

    const normalized: ConversationMessage[] = [];
    const knownUserPatterns = /user|human|you|prompt|question/i;
    const knownAiPatterns = /assistant|ai|bot|response|answer|model|gpt|claude|gemini|copilot|llm/i;

    for (let i = 0; i < nodes.length; i++) {
      progress?.throwIfCancelled();
      const node = nodes[i];
      const cls = `${node.className} ${node.id} ${node.getAttribute('data-role') || ''}`;
      let role: MessageRole;
      if (knownUserPatterns.test(cls)) role = 'user';
      else if (knownAiPatterns.test(cls)) role = 'assistant';
      else role = i % 2 === 0 ? 'user' : 'assistant'; // alternating fallback

      const blocks = normalizeElementToBlocks(node);
      const rawText = (node.textContent || '').trim();
      if (!rawText) continue;

      normalized.push({
        id: generateId('msg'),
        role,
        sequence: normalized.length + 1,
        blocks: blocks.length > 0 ? blocks : [{ type: 'paragraph', text: rawText }],
        citations: [],
        attachments: [],
        rawText,
      });
    }

    return createUniversalConversation({
      title: this.getConversationTitle(doc),
      platform: 'generic',
      platformName: 'AI Chat',
      sourceUrl: url,
      messages: normalized,
      warnings,
      isComplete: true,
    });
  }
}
