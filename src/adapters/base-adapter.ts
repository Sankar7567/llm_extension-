import { createUniversalConversation } from '../core/conversation-model';
import { normalizeElementToBlocks } from '../core/normalizer';
import type { ProgressManager } from '../core/progress-manager';
import { sanitizeUrl } from '../core/sanitization';
import type {
  AttachmentBlock,
  Citation,
  ConversationMessage,
  ExtractionWarning,
  MessageRole,
  PlatformId,
  UniversalConversation,
} from '../shared/types';
import { generateId } from '../shared/utilities';

export interface PlatformAdapter {
  readonly id: PlatformId;
  readonly name: string;
  canHandle(doc: Document, url: string): boolean;
  getConversationTitle(doc: Document): string;
  getMessageCountHint(doc: Document): number;
  loadMoreHistory?(doc: Document, progress?: ProgressManager): Promise<void>;
  extract(doc: Document, url: string, progress?: ProgressManager): Promise<UniversalConversation>;
}

export interface ExtractedRawMessage {
  id?: string;
  role: MessageRole;
  contentEl: HTMLElement;
  timestamp?: string;
  authorName?: string;
  citations?: Citation[];
  attachments?: AttachmentBlock[];
}

export abstract class BasePlatformAdapter implements PlatformAdapter {
  abstract readonly id: PlatformId;
  abstract readonly name: string;

  abstract canHandle(doc: Document, url: string): boolean;

  protected abstract findRawMessages(doc: Document): {
    messages: ExtractedRawMessage[];
    isComplete: boolean;
    warnings: ExtractionWarning[];
  };

  getConversationTitle(doc: Document): string {
    const raw = doc.title || '';
    const cleaned = raw
      .replace(/\s*[-|–]\s*(ChatGPT|Claude|Gemini|Microsoft Copilot|Copilot|Perplexity|DeepSeek|Grok|Le Chat|Mistral).*$/i, '')
      .trim();
    return cleaned || `${this.name} Conversation`;
  }

  getMessageCountHint(doc: Document): number {
    try {
      return this.findRawMessages(doc).messages.length;
    } catch (error) {
      console.debug(`Could not count messages for ${this.name}.`, error);
      return 0;
    }
  }

  protected queryFirst(root: ParentNode, selectors: string[]): HTMLElement | null {
    for (const sel of selectors) {
      const el = root.querySelector(sel);
      if (el instanceof HTMLElement) return el;
    }
    return null;
  }

  protected queryAllFirstMatching(root: ParentNode, selectors: string[]): HTMLElement[] {
    for (const sel of selectors) {
      const els = Array.from(root.querySelectorAll(sel)).filter(
        (el): el is HTMLElement => el instanceof HTMLElement
      );
      if (els.length > 0) return els;
    }
    return [];
  }

  protected extractCitationsFromElement(el: HTMLElement): Citation[] {
    const citations: Citation[] = [];
    const seen = new Set<string>();
    const links = Array.from(
      el.querySelectorAll('a[href][data-citation], a[href][class*="citation"], .citations a[href], [class*="source"] a[href]')
    );
    for (const a of links) {
      const href = sanitizeUrl(a.getAttribute('href'));
      if (!href || seen.has(href)) continue;
      seen.add(href);
      citations.push({
        id: generateId('cit'),
        index: citations.length + 1,
        title: a.textContent?.trim() || href,
        url: href,
      });
    }
    return citations;
  }

  protected extractAttachmentsFromElement(el: HTMLElement): AttachmentBlock[] {
    const attachments: AttachmentBlock[] = [];
    const nodes = Array.from(
      el.querySelectorAll('[data-testid*="attachment"], [class*="attachment"], [class*="file-card"], a[download]')
    );
    for (const node of nodes) {
      const name =
        node.getAttribute('download') ||
        node.getAttribute('aria-label') ||
        node.textContent?.trim() ||
        '';
      if (!name || name.length > 160) continue;
      const href = node instanceof HTMLAnchorElement ? sanitizeUrl(node.getAttribute('href')) : undefined;
      attachments.push({
        type: 'attachment',
        name,
        url: href || undefined,
      });
    }
    return attachments;
  }

  async loadMoreHistory(doc: Document, progress?: ProgressManager): Promise<void> {
    const container =
      this.queryFirst(doc, ['main', '[role="main"]', '[class*="conversation"]', '[class*="chat"]']) ||
      doc.scrollingElement;
    if (!container || typeof (container as HTMLElement).scrollTop !== 'number') return;

    const scrollable = container as HTMLElement;
    const maxSteps = 8;
    let prevHeight = scrollable.scrollHeight;
    for (let i = 0; i < maxSteps; i++) {
      progress?.throwIfCancelled();
      if (scrollable.scrollTop <= 0) break;
      scrollable.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 350));
      if (scrollable.scrollHeight === prevHeight) break;
      prevHeight = scrollable.scrollHeight;
    }
  }

  async extract(doc: Document, url: string, progress?: ProgressManager): Promise<UniversalConversation> {
    const { messages: rawMessages, isComplete, warnings } = this.findRawMessages(doc);
    const normalized: ConversationMessage[] = [];

    for (let i = 0; i < rawMessages.length; i++) {
      progress?.throwIfCancelled();
      const raw = rawMessages[i];
      const blocks = normalizeElementToBlocks(raw.contentEl);
      const rawText = (raw.contentEl.textContent || '').trim();

      if (blocks.length === 0 && !rawText) continue;

      normalized.push({
        id: raw.id || generateId('msg'),
        role: raw.role,
        sequence: normalized.length + 1,
        timestamp: raw.timestamp,
        authorName: raw.authorName || (raw.role === 'user' ? 'User' : this.name),
        blocks: blocks.length > 0 ? blocks : [{ type: 'paragraph', text: rawText }],
        citations: raw.citations ?? this.extractCitationsFromElement(raw.contentEl),
        attachments: raw.attachments ?? this.extractAttachmentsFromElement(raw.contentEl),
        rawText,
      });
    }

    if (normalized.length === 0) {
      warnings.push({
        code: 'PARTIAL_DOM',
        message: `No messages could be extracted from ${this.name}. The page structure may have changed or the conversation is empty.`,
      });
    }

    return createUniversalConversation({
      title: this.getConversationTitle(doc),
      platform: this.id,
      platformName: this.name,
      sourceUrl: url,
      messages: normalized,
      warnings,
      isComplete,
    });
  }
}
