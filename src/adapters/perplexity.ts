import type { ExtractionWarning } from '../shared/types';
import { BasePlatformAdapter, type ExtractedRawMessage } from './base-adapter';

export class PerplexityAdapter extends BasePlatformAdapter {
  readonly id = 'perplexity' as const;
  readonly name = 'Perplexity';

  canHandle(_doc: Document, url: string): boolean {
    try {
      const host = new URL(url).hostname;
      return host === 'www.perplexity.ai' || host === 'perplexity.ai';
    } catch {
      return false;
    }
  }

  override getConversationTitle(doc: Document): string {
    const h1 = this.queryFirst(doc, ['h1.line-clamp-2', 'h1', '[class*="query-title"]']);
    return h1?.textContent?.trim() || super.getConversationTitle(doc);
  }

  protected findRawMessages(doc: Document): {
    messages: ExtractedRawMessage[];
    isComplete: boolean;
    warnings: ExtractionWarning[];
  } {
    const warnings: ExtractionWarning[] = [];
    const messages: ExtractedRawMessage[] = [];

    // User queries come first, then AI answers interleaved
    const userNodes = this.queryAllFirstMatching(doc, [
      '[class*="UserMessage"], [data-testid="user-message"]',
      'section > div > h2, [class*="query"] h2',
    ]);
    const answerNodes = this.queryAllFirstMatching(doc, [
      '[class*="AnswerBody"], [data-testid="answer-block"]',
      '[class*="prose"][class*="max-w"]',
    ]);

    const maxLen = Math.max(userNodes.length, answerNodes.length);
    for (let i = 0; i < maxLen; i++) {
      if (userNodes[i]) {
        messages.push({ role: 'user', contentEl: userNodes[i] });
      }
      if (answerNodes[i]) {
        messages.push({
          role: 'assistant',
          contentEl: answerNodes[i],
          citations: this.extractCitationsFromElement(answerNodes[i]),
        });
      }
    }

    return { messages, isComplete: true, warnings };
  }
}
