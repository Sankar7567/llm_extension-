import type {
  ContentBlock,
  ConversationMessage,
  ConversationStats,
  ExtractionWarning,
  PlatformId,
  SelectionMode,
  UniversalConversation,
} from '../shared/types';
import { generateId } from '../shared/utilities';

export function computeConversationStats(messages: ConversationMessage[]): ConversationStats {
  let userMessages = 0;
  let assistantMessages = 0;
  let imageCount = 0;
  let embeddedImageCount = 0;
  let failedImageCount = 0;
  let codeBlockCount = 0;
  let tableCount = 0;
  let mathCount = 0;
  let linkCount = 0;
  let citationCount = 0;

  const walkBlocks = (blocks: ContentBlock[]) => {
    for (const block of blocks) {
      switch (block.type) {
        case 'image':
          imageCount++;
          if (block.status === 'embedded' && block.dataUrl) embeddedImageCount++;
          else if (block.status === 'failed' || block.status === 'metadata_only') failedImageCount++;
          break;
        case 'code':
          codeBlockCount++;
          break;
        case 'table':
          tableCount++;
          break;
        case 'math':
          mathCount++;
          break;
        case 'link':
          linkCount++;
          break;
        case 'ordered_list':
        case 'unordered_list':
          for (const item of block.items) {
            if (item.runs) {
              linkCount += item.runs.filter((r) => Boolean(r.href)).length;
            }
            if (item.children) walkBlocks(item.children);
          }
          break;
        case 'quote':
          if (block.children) walkBlocks(block.children);
          break;
        case 'paragraph':
        case 'heading':
          if (block.runs) {
            linkCount += block.runs.filter((r) => Boolean(r.href)).length;
          }
          break;
      }
    }
  };

  for (const msg of messages) {
    if (msg.role === 'user') userMessages++;
    else if (msg.role === 'assistant') assistantMessages++;
    citationCount += msg.citations.length;
    walkBlocks(msg.blocks);
  }

  return {
    totalMessages: messages.length,
    userMessages,
    assistantMessages,
    imageCount,
    embeddedImageCount,
    failedImageCount,
    codeBlockCount,
    tableCount,
    mathCount,
    linkCount,
    citationCount,
  };
}

export function createUniversalConversation(params: {
  id?: string;
  title: string;
  platform: PlatformId;
  platformName: string;
  sourceUrl: string;
  messages: ConversationMessage[];
  warnings?: ExtractionWarning[];
  isComplete?: boolean;
}): UniversalConversation {
  const warnings: ExtractionWarning[] = [...(params.warnings ?? [])];
  const messages = deduplicateAndSortMessages(params.messages, warnings);
  return {
    schemaVersion: '1.0',
    id: params.id || generateId('conv'),
    title: params.title.trim() || `${params.platformName} Conversation`,
    platform: params.platform,
    platformName: params.platformName,
    sourceUrl: params.sourceUrl,
    extractedAt: new Date().toISOString(),
    isComplete: params.isComplete ?? true,
    messages,
    warnings,
    stats: computeConversationStats(messages),
  };
}

export function deduplicateAndSortMessages(
  messages: ConversationMessage[],
  warnings: ExtractionWarning[]
): ConversationMessage[] {
  const seenFingerprints = new Set<string>();
  const deduped: ConversationMessage[] = [];
  let dupCount = 0;

  const sorted = [...messages].sort((a, b) => a.sequence - b.sequence);
  for (const msg of sorted) {
    const fingerprint = `${msg.role}::${msg.rawText.trim().slice(0, 300)}::${msg.blocks.length}`;
    if (msg.rawText.trim().length > 0 && seenFingerprints.has(fingerprint)) {
      dupCount++;
      continue;
    }
    if (msg.rawText.trim().length > 0) {
      seenFingerprints.add(fingerprint);
    }
    deduped.push({
      ...msg,
      sequence: deduped.length + 1,
    });
  }

  if (dupCount > 0) {
    warnings.push({
      code: 'DUPLICATE_DETECTED',
      message: `Removed ${dupCount} duplicate message(s) detected during DOM extraction.`,
    });
  }

  return deduped;
}

export function applySelectionToConversation(
  conversation: UniversalConversation,
  options: {
    mode: SelectionMode;
    selectedMessageIds?: string[];
    fromMessageId?: string;
    rangeStart?: number;
    rangeEnd?: number;
    customTitle?: string;
  }
): UniversalConversation {
  let filtered = conversation.messages;

  if (options.mode === 'selected' && options.selectedMessageIds) {
    const idSet = new Set(options.selectedMessageIds);
    filtered = conversation.messages.filter((m) => idSet.has(m.id));
  } else if (options.mode === 'from_message' && options.fromMessageId) {
    const idx = conversation.messages.findIndex((m) => m.id === options.fromMessageId);
    filtered = idx >= 0 ? conversation.messages.slice(idx) : conversation.messages;
  } else if (options.mode === 'range') {
    const start = Math.max(1, options.rangeStart ?? 1);
    const end = Math.min(conversation.messages.length, options.rangeEnd ?? conversation.messages.length);
    filtered = conversation.messages.filter((m) => m.sequence >= start && m.sequence <= end);
  }

  return {
    ...conversation,
    title: options.customTitle?.trim() ? options.customTitle.trim() : conversation.title,
    messages: filtered,
    stats: computeConversationStats(filtered),
  };
}
