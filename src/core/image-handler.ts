import type { FetchImageResponse } from '../shared/messages';
import type { ContentBlock, ExtractionWarning, ImageBlock, UniversalConversation } from '../shared/types';
import { getBrowserApi } from '../shared/utilities';
import type { ProgressManager } from './progress-manager';
import { sanitizeSvg, sanitizeUrl } from './sanitization';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'image/bmp',
]);

export function isAllowedImageMime(mime: string | undefined | null): boolean {
  if (!mime) return false;
  const base = mime.split(';')[0].trim().toLowerCase();
  return ALLOWED_IMAGE_MIMES.has(base);
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image blob'));
    reader.readAsDataURL(blob);
  });
}

async function fetchImageInPage(url: string, maxBytes: number): Promise<FetchImageResponse> {
  try {
    const resp = await fetch(url, { credentials: 'include' });
    if (!resp.ok) {
      return { ok: false, error: `HTTP ${resp.status} ${resp.statusText}` };
    }
    const contentType = resp.headers.get('content-type') || '';
    const blob = await resp.blob();
    const mimeType = (blob.type || contentType).split(';')[0].trim().toLowerCase();
    if (mimeType && !isAllowedImageMime(mimeType)) {
      return { ok: false, error: `Unsupported MIME type: ${mimeType}` };
    }
    if (blob.size > maxBytes) {
      return { ok: false, error: `Image exceeds size limit (${blob.size} > ${maxBytes} bytes)` };
    }
    let dataUrl = await blobToDataUrl(blob);
    if (mimeType === 'image/svg+xml') {
      const svgText = await blob.text();
      const cleanSvg = sanitizeSvg(svgText);
      dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
    }
    return { ok: true, dataUrl, mimeType: mimeType || 'image/png', byteSize: blob.size };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function fetchImageViaBackground(url: string, maxBytes: number): Promise<FetchImageResponse> {
  const api = getBrowserApi();
  if (!api?.runtime?.sendMessage) {
    return { ok: false, error: 'Background messaging unavailable' };
  }
  try {
    const res = (await api.runtime.sendMessage({
      type: 'FETCH_IMAGE_AS_DATA_URL',
      url,
      maxBytes,
    })) as FetchImageResponse;
    return res ?? { ok: false, error: 'Empty response from background' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function collectImageBlocks(blocks: ContentBlock[]): ImageBlock[] {
  const images: ImageBlock[] = [];
  for (const b of blocks) {
    if (b.type === 'image') images.push(b);
    else if (b.type === 'ordered_list' || b.type === 'unordered_list') {
      for (const item of b.items) {
        if (item.children) images.push(...collectImageBlocks(item.children));
      }
    } else if (b.type === 'quote' && b.children) {
      images.push(...collectImageBlocks(b.children));
    }
  }
  return images;
}

export async function processConversationImages(
  conversation: UniversalConversation,
  options: { embedImages: boolean; maxImageSizeMb: number; progress?: ProgressManager }
): Promise<UniversalConversation> {
  const maxBytes = Math.max(1, options.maxImageSizeMb) * 1024 * 1024;
  const allImages: Array<{ msgId: string; block: ImageBlock }> = [];

  for (const msg of conversation.messages) {
    for (const img of collectImageBlocks(msg.blocks)) {
      allImages.push({ msgId: msg.id, block: img });
    }
  }

  if (allImages.length === 0) return conversation;

  const warnings: ExtractionWarning[] = [...conversation.warnings];
  let embeddedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < allImages.length; i++) {
    options.progress?.throwIfCancelled();
    const { msgId, block } = allImages[i];
    options.progress?.emit({
      stage: 'images',
      percent: Math.round(65 + ((i + 1) / allImages.length) * 30),
      message: `Processing image ${i + 1} of ${allImages.length}...`,
      processedImages: i + 1,
      totalImages: allImages.length,
    });

    if (!options.embedImages) {
      if (!block.dataUrl) {
        block.status = 'metadata_only';
      } else {
        embeddedCount++;
      }
      continue;
    }

    if (block.dataUrl) {
      block.status = 'embedded';
      embeddedCount++;
      continue;
    }

    const safeSrc = sanitizeUrl(block.src);
    if (!safeSrc && !block.src.startsWith('blob:')) {
      block.status = 'failed';
      block.error = 'Blocked unsafe image URL';
      failedCount++;
      warnings.push({
        code: 'IMAGE_FETCH_FAILED',
        messageId: msgId,
        message: `Blocked unsafe image URL: ${block.src.slice(0, 80)}`,
      });
      continue;
    }

    // Try in-page fetch first (works for blob: URLs and same-origin authenticated images)
    let result = await fetchImageInPage(block.src, maxBytes);
    if (!result.ok && !block.src.startsWith('blob:')) {
      // Fallback to background script fetch (handles cross-origin images with extension host permissions)
      result = await fetchImageViaBackground(block.src, maxBytes);
    }

    if (result.ok && result.dataUrl) {
      block.dataUrl = result.dataUrl;
      block.status = 'embedded';
      block.metadata.mimeType = result.mimeType;
      block.metadata.byteSize = result.byteSize;
      embeddedCount++;
    } else {
      block.status = 'failed';
      block.error = result.error || 'Could not retrieve image';
      failedCount++;
      warnings.push({
        code: result.error?.includes('size limit')
          ? 'IMAGE_TOO_LARGE'
          : result.error?.includes('MIME')
            ? 'IMAGE_UNSUPPORTED_MIME'
            : 'IMAGE_FETCH_FAILED',
        messageId: msgId,
        message: `Image retrieval failed (${block.alt || block.src.slice(0, 60)}): ${block.error}`,
      });
    }
  }

  return {
    ...conversation,
    warnings,
    stats: {
      ...conversation.stats,
      embeddedImageCount: embeddedCount,
      failedImageCount: failedCount,
    },
  };
}
