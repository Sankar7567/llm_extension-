import type {
  ContentBlock,
  ExportResult,
  ExportSettings,
  UniversalConversation,
} from '../shared/types';

/** Shared helper: collect all image dataUrls keyed by imageId for embedding */
export function collectEmbeddedImages(conversation: UniversalConversation): Map<string, string> {
  const map = new Map<string, string>();
  const scanBlocks = (blocks: ContentBlock[]) => {
    for (const b of blocks) {
      if (b.type === 'image' && b.dataUrl && b.status === 'embedded') {
        map.set(b.id, b.dataUrl);
      } else if (b.type === 'ordered_list' || b.type === 'unordered_list') {
        for (const item of b.items) {
          if (item.children) scanBlocks(item.children);
        }
      } else if (b.type === 'quote' && b.children) {
        scanBlocks(b.children);
      }
    }
  };
  for (const msg of conversation.messages) {
    scanBlocks(msg.blocks);
  }
  return map;
}

export interface Exporter {
  format: string;
  export(
    conversation: UniversalConversation,
    settings: ExportSettings,
    customTitle?: string
  ): Promise<ExportResult>;
}
