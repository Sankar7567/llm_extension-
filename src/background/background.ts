import type {
  ExtractConversationResponse,
  FetchImageResponse,
  OpenPreviewResponse,
} from '../shared/messages';
import type { UniversalConversation } from '../shared/types';
import { getBrowserApi } from '../shared/utilities';

const api = getBrowserApi()!;

/** In-memory job store: jobId → conversation JSON */
const previewJobs = new Map<string, string>();

function generateJobId(): string {
  return `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Fetch an image from a URL using the extension's host permissions */
async function fetchImageAsDataUrl(
  url: string,
  maxBytes: number
): Promise<FetchImageResponse> {
  try {
    const resp = await fetch(url, { credentials: 'include' });
    if (!resp.ok) {
      return { ok: false, error: `HTTP ${resp.status}` };
    }
    const contentType = resp.headers.get('content-type') || '';
    const buffer = await resp.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      return { ok: false, error: `Image too large: ${buffer.byteLength} bytes` };
    }
    const mimeType = contentType.split(';')[0].trim() || 'image/png';
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp', 'image/svg+xml'];
    if (!allowed.some((m) => mimeType.startsWith(m.split('/')[0]))) {
      return { ok: false, error: `Unsupported MIME: ${mimeType}` };
    }
    const bytes = new Uint8Array(buffer);
    const binary = bytes.reduce((acc, b) => acc + String.fromCharCode(b), '');
    const base64 = btoa(binary);
    const dataUrl = `data:${mimeType};base64,${base64}`;
    return { ok: true, dataUrl, mimeType, byteSize: buffer.byteLength };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Message handler */
api.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const msg = message as Record<string, unknown>;
  if (!msg || typeof msg.type !== 'string') return false;

  switch (msg.type) {
    case 'OPEN_PREVIEW': {
      const conv = msg.conversation as UniversalConversation;
      const jobId = generateJobId();
      previewJobs.set(jobId, JSON.stringify(conv));
      const previewUrl = api.runtime.getURL(`preview/preview.html?job=${encodeURIComponent(jobId)}`);
      api.tabs.create({ url: previewUrl });
      const resp: OpenPreviewResponse = { ok: true, jobId };
      sendResponse(resp);
      return false;
    }

    case 'GET_ACTIVE_PREVIEW_JOB': {
      const jobId = msg.jobId as string;
      const data = previewJobs.get(jobId);
      sendResponse({ ok: Boolean(data), data: data || null });
      return false;
    }

    case 'CLEAR_PREVIEW_JOB': {
      previewJobs.delete(msg.jobId as string);
      sendResponse({ ok: true });
      return false;
    }

    case 'FETCH_IMAGE_AS_DATA_URL': {
      const { url, maxBytes } = msg as { url: string; maxBytes: number };
      fetchImageAsDataUrl(url, maxBytes || 10 * 1024 * 1024).then(sendResponse);
      return true; // async
    }

    case 'OPEN_SETTINGS': {
      api.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return false;
    }

    default:
      return false;
  }
});

/** On extension install/update */
api.runtime.onInstalled.addListener(() => {
  console.log('[UACE] Universal AI Chat Exporter installed/updated.');
});
