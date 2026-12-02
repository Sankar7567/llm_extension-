import type {
  ExtractConversationResponse,
  FetchImageResponse,
  OpenPreviewResponse,
} from '../shared/messages';
import type { UniversalConversation } from '../shared/types';
import { getBrowserApi } from '../shared/utilities';
import { classifyOperationFailure, createOperationId, errorMessage, traceOperation } from '../shared/operation';

const api = getBrowserApi()!;

/** Session storage survives Firefox MV3 event page suspension without writing chats to disk. */
const PREVIEW_JOB_PREFIX = 'uace_preview_job_';
const DOWNLOAD_TIMEOUT_MS = 120_000;
const activeExports = new Map<string, { tabId: number; state: 'EXTRACTING' | 'OPENING_PREVIEW' }>();

function generateJobId(): string {
  return `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Create and own the file URL here so Firefox cannot lose it with the preview document. */
async function downloadGeneratedFile(
  bytes: ArrayBuffer,
  mimeType: string,
  filename: string,
  operationId: string,
): Promise<{ ok: boolean; error?: string }> {
  let objectUrl: string | undefined;
  let failurePhase = 'validate_payload';
  const startedAt = performance.now();
  try {
    if (bytes.byteLength === 0) return { ok: false, error: 'The generated file is empty.' };
    failurePhase = 'create_blob_url';
    objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType || 'application/octet-stream' }));
    failurePhase = 'downloads.download';
    const downloadId = await api.downloads.download({ url: objectUrl, filename, saveAs: false });
    failurePhase = 'downloads.onChanged';
    const result = await waitForDownload(downloadId);
    if (result.state === 'complete') {
      traceOperation(operationId, 'download', 'completed', { durationMs: Math.round(performance.now() - startedAt), byteLength: bytes.byteLength });
      return { ok: true };
    }
    const error = result.error === 'OPERATION_TIMED_OUT'
      ? 'The download exceeded its 120 second limit and was cancelled.'
      : `Firefox could not save the file${result.error ? `: ${result.error}` : '.'}`;
    traceOperation(operationId, 'download', result.error === 'OPERATION_TIMED_OUT' ? 'timed_out' : 'failed', {
      durationMs: Math.round(performance.now() - startedAt),
      category: result.error === 'OPERATION_TIMED_OUT' ? 'TIMEOUT' : 'DOWNLOAD_FAILED',
      errorName: result.error || 'Interrupted',
    });
    return { ok: false, error };
  } catch (err) {
    traceOperation(operationId, 'download', 'failed', {
      durationMs: Math.round(performance.now() - startedAt),
      category: classifyOperationFailure(err),
      failurePhase,
      errorName: err instanceof Error ? err.name : 'NonError',
    });
    return { ok: false, error: `${failurePhase}: ${errorMessage(err)}` };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

async function waitForDownload(downloadId: number): Promise<{ state: 'complete' | 'interrupted'; error?: string }> {
  const onChanged = api.downloads.onChanged;
  if (!onChanged) throw new Error('Firefox download change events are unavailable.');

  return new Promise((resolve) => {
    let finished = false;
    let timeoutRequested = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (result: { state: 'complete' | 'interrupted'; error?: string }) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      onChanged.removeListener(listener);
      resolve(result);
    };
    const listener = (delta: { id: number; state?: { current?: 'in_progress' | 'complete' | 'interrupted' }; error?: { current?: string } }) => {
      if (delta.id !== downloadId || !delta.state?.current) return;
      if (delta.state.current === 'complete') finish({ state: 'complete' });
      if (delta.state.current === 'interrupted') finish({ state: 'interrupted', error: timeoutRequested ? 'OPERATION_TIMED_OUT' : delta.error?.current });
    };

    onChanged.addListener(listener);
    timer = setTimeout(() => {
      timeoutRequested = true;
      void api.downloads.search({ id: downloadId }).then(async ([item]) => {
        if (item?.state === 'complete') {
          finish({ state: 'complete' });
          return;
        }
        try {
          await api.downloads.cancel(downloadId);
          const [afterCancel] = await api.downloads.search({ id: downloadId });
          finish(afterCancel?.state === 'complete'
            ? { state: 'complete' }
            : { state: 'interrupted', error: 'OPERATION_TIMED_OUT' });
        } catch (error: unknown) {
          const [afterFailure] = await api.downloads.search({ id: downloadId }).catch(() => []);
          finish(afterFailure?.state === 'complete'
            ? { state: 'complete' }
            : { state: 'interrupted', error: `OPERATION_TIMED_OUT: ${errorMessage(error)}` });
        }
      }).catch((error: unknown) => {
        finish({ state: 'interrupted', error: `OPERATION_TIMED_OUT: ${errorMessage(error)}` });
      });
    }, DOWNLOAD_TIMEOUT_MS);

    void api.downloads.search({ id: downloadId }).then(([item]) => {
      if (!item) finish({ state: 'interrupted', error: 'DOWNLOAD_NOT_FOUND' });
      else if (item.state === 'complete') finish({ state: 'complete' });
      else if (item.state === 'interrupted') finish({ state: 'interrupted', error: item.error });
    }).catch((error: unknown) => finish({ state: 'interrupted', error: errorMessage(error) }));
  });
}

async function openPreview(
  conversation: UniversalConversation,
  quickSelection: boolean,
  operationId: string,
): Promise<OpenPreviewResponse> {
  const session = api.storage?.session;
  if (!session) return { ok: false, error: 'Temporary session storage is unavailable in this browser.' };
  const jobId = generateJobId();
  const jobKey = `${PREVIEW_JOB_PREFIX}${jobId}`;
  const startedAt = performance.now();
  traceOperation(operationId, 'open_preview', 'started');
  await session.set({ [jobKey]: JSON.stringify(conversation) });
  const popupPath = api.runtime.getManifest().action?.default_popup || 'popup/popup.html';
  const resourcePrefix = popupPath.endsWith('popup/popup.html')
    ? popupPath.slice(0, -'popup/popup.html'.length)
    : '';
  const quickQuery = quickSelection ? '&quick=1' : '';
  const opQuery = `&op=${encodeURIComponent(operationId)}`;
  const previewUrl = api.runtime.getURL(`${resourcePrefix}preview/preview.html?job=${encodeURIComponent(jobId)}${quickQuery}${opQuery}`);
  await api.tabs.create({ url: previewUrl });
  traceOperation(operationId, 'open_preview', 'completed', {
    durationMs: Math.round(performance.now() - startedAt),
    messageCount: conversation.messages.length,
  });
  return { ok: true, jobId };
}

async function startExport(tabId: number, tabUrl: string, operationId: string, quickSelection: boolean): Promise<OpenPreviewResponse> {
  if (activeExports.has(operationId)) return { ok: false, error: 'This export operation is already running.' };
  activeExports.set(operationId, { tabId, state: 'EXTRACTING' });
  const startedAt = performance.now();
  let stage = 'extract';
  traceOperation(operationId, 'extract', 'started', { owner: 'background', tabId });
  try {
    const response = await api.tabs.sendMessage(tabId, {
      type: 'EXTRACT_CONVERSATION', operationId, options: { scrollHistory: true },
    }) as { ok?: boolean; conversation?: UniversalConversation; error?: string };
    if (!response?.ok || !response.conversation) {
      throw new Error(response?.error || 'The content script returned no conversation.');
    }
    traceOperation(operationId, 'extract', 'completed', {
      durationMs: Math.round(performance.now() - startedAt),
      messageCount: response.conversation.messages.length,
    });
    const active = activeExports.get(operationId);
    if (active) active.state = 'OPENING_PREVIEW';
    stage = 'open_preview';
    return await openPreview(response.conversation, quickSelection, operationId);
  } catch (error) {
    let category = classifyOperationFailure(error);
    if (category === 'CONTENT_SCRIPT_DISCONNECTED') {
      try {
        const currentTab = await api.tabs.get(tabId);
        if (currentTab.url && currentTab.url !== tabUrl) category = 'TAB_NAVIGATED';
      } catch {
        category = 'TAB_NAVIGATED';
      }
    }
    traceOperation(operationId, stage, category === 'USER_CANCELLED' ? 'cancelled' : category === 'TIMEOUT' ? 'timed_out' : 'failed', {
      durationMs: Math.round(performance.now() - startedAt), category,
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    return { ok: false, error: `${category}: ${errorMessage(error)}` };
  } finally {
    activeExports.delete(operationId);
  }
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
    case 'START_EXPORT': {
      const { tabId, tabUrl, operationId, quickSelection } = msg as {
        tabId: number;
        tabUrl: string;
        operationId: string;
        quickSelection?: boolean;
      };
      if (!Number.isInteger(tabId) || typeof tabUrl !== 'string' || typeof operationId !== 'string' || !operationId) {
        sendResponse({ ok: false, error: 'The export request is missing a valid tab or operation ID.' });
        return false;
      }
      startExport(tabId, tabUrl, operationId, quickSelection === true).then(sendResponse);
      return true;
    }

    case 'CANCEL_EXPORT': {
      const operationId = msg.operationId;
      const active = typeof operationId === 'string' ? activeExports.get(operationId) : undefined;
      if (!active) {
        sendResponse({ ok: false, error: 'The export is no longer active.' });
        return false;
      }
      api.tabs.sendMessage(active.tabId, { type: 'CANCEL_EXTRACTION', operationId }).then(sendResponse).catch((error) => {
        sendResponse({ ok: false, error: `${classifyOperationFailure(error)}: ${errorMessage(error)}` });
      });
      return true;
    }

    case 'OPEN_PREVIEW': {
      const conv = msg.conversation as UniversalConversation;
      const operationId = typeof msg.operationId === 'string' ? msg.operationId : createOperationId();
      openPreview(conv, msg.quickSelection === true, operationId).then(sendResponse).catch((error) => {
        traceOperation(operationId, 'open_preview', 'failed', { category: classifyOperationFailure(error), errorName: error instanceof Error ? error.name : 'NonError' });
        sendResponse({ ok: false, error: `Could not open preview: ${errorMessage(error)}` } satisfies OpenPreviewResponse);
      });
      return true;
    }

    case 'GET_ACTIVE_PREVIEW_JOB': {
      const jobId = msg.jobId as string;
      const session = api.storage?.session;
      if (!session || typeof jobId !== 'string') {
        sendResponse({ ok: false, data: null, error: 'Preview storage is unavailable.' });
        return false;
      }
      session.get(`${PREVIEW_JOB_PREFIX}${jobId}`).then((result) => {
        const data = result[`${PREVIEW_JOB_PREFIX}${jobId}`];
        sendResponse({ ok: typeof data === 'string', data: typeof data === 'string' ? data : null });
      }).catch((err) => {
        sendResponse({ ok: false, data: null, error: `Could not load preview: ${err instanceof Error ? err.message : String(err)}` });
      });
      return true;
    }

    case 'CLEAR_PREVIEW_JOB': {
      const session = api.storage?.session;
      if (!session || typeof msg.jobId !== 'string') {
        sendResponse({ ok: false, error: 'Preview storage is unavailable.' });
        return false;
      }
      session.remove(`${PREVIEW_JOB_PREFIX}${msg.jobId}`).then(() => sendResponse({ ok: true })).catch((err) => {
        sendResponse({ ok: false, error: `Could not clear preview: ${err instanceof Error ? err.message : String(err)}` });
      });
      return true;
    }

    case 'FETCH_IMAGE_AS_DATA_URL': {
      const { url, maxBytes } = msg as { url: string; maxBytes: number };
      fetchImageAsDataUrl(url, maxBytes || 10 * 1024 * 1024).then(sendResponse);
      return true; // async
    }

    case 'DOWNLOAD_GENERATED_FILE': {
      const { bytes, mimeType, filename } = msg as {
        bytes?: ArrayBuffer | ArrayBufferView;
        bytesBase64?: string;
        mimeType: string;
        filename: string;
      };
      const operationId = typeof msg.operationId === 'string' ? msg.operationId : createOperationId();
      let payload: ArrayBuffer | undefined;
      if (typeof msg.bytesBase64 === 'string') {
        try {
          const binary = atob(msg.bytesBase64);
          const view = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) view[i] = binary.charCodeAt(i);
          payload = view.buffer;
        } catch (err) {
          sendResponse({ ok: false, error: `The generated file data is invalid: ${err instanceof Error ? err.message : String(err)}` });
          return false;
        }
      } else if (Object.prototype.toString.call(bytes) === '[object ArrayBuffer]') {
        payload = bytes as ArrayBuffer;
      } else if (ArrayBuffer.isView(bytes)) {
        payload = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength).slice().buffer;
      }
      if (!payload || typeof filename !== 'string' || !filename.trim()) {
        sendResponse({ ok: false, error: 'The generated file data or filename is invalid.' });
        return false;
      }
      downloadGeneratedFile(payload, typeof mimeType === 'string' ? mimeType : '', filename, operationId).then(sendResponse);
      return true;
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
