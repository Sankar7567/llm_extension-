import { getAdapterForDocument } from '../adapters/registry';
import type { ExportSettings, PlatformDetectionResult, UniversalConversation } from '../shared/types';
import { processConversationImages } from './image-handler';
import type { ProgressManager } from './progress-manager';

export function detectCurrentPlatform(doc: Document, url: string): PlatformDetectionResult {
  const adapter = getAdapterForDocument(doc, url);
  if (!adapter) {
    return {
      supported: false,
      platform: 'generic',
      platformName: 'Unsupported Page',
      reason: 'No AI chat conversation detected on this page.',
    };
  }
  const title = adapter.getConversationTitle(doc);
  const count = adapter.getMessageCountHint(doc);
  return {
    supported: true,
    platform: adapter.id,
    platformName: adapter.name,
    conversationTitle: title,
    messageCount: count,
  };
}

export async function extractConversationFromDocument(
  doc: Document,
  url: string,
  settings: ExportSettings,
  options: { scrollHistory?: boolean; progress?: ProgressManager } = {}
): Promise<UniversalConversation> {
  const { progress } = options;
  progress?.emit({
    stage: 'detecting',
    percent: 5,
    message: 'Detecting AI platform...',
  });

  const adapter = getAdapterForDocument(doc, url);
  if (!adapter) {
    throw new Error('This page does not appear to contain a supported AI chat conversation.');
  }

  if (settings.enabledPlatforms[adapter.id] === false) {
    throw new Error(`${adapter.name} extraction is disabled in extension settings.`);
  }

  progress?.throwIfCancelled();

  if (options.scrollHistory && adapter.loadMoreHistory) {
    progress?.emit({
      stage: 'scrolling',
      percent: 15,
      message: `Loading conversation history on ${adapter.name}...`,
    });
    await adapter.loadMoreHistory(doc, progress);
  }

  progress?.throwIfCancelled();
  progress?.emit({
    stage: 'extracting',
    percent: 40,
    message: `Extracting messages from ${adapter.name}...`,
  });

  let conversation = await adapter.extract(doc, url, progress);

  progress?.throwIfCancelled();
  progress?.emit({
    stage: 'normalizing',
    percent: 60,
    message: `Normalized ${conversation.messages.length} message(s)...`,
    extractedMessages: conversation.messages.length,
  });

  conversation = await processConversationImages(conversation, {
    embedImages: settings.embedImages,
    maxImageSizeMb: settings.maxImageSizeMb,
    progress,
  });

  progress?.emit({
    stage: 'done',
    percent: 100,
    message: 'Extraction complete.',
    extractedMessages: conversation.messages.length,
    totalImages: conversation.stats.imageCount,
  });

  return conversation;
}
