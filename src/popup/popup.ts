import type { DetectPlatformResponse } from '../shared/messages';
import type { OpenPreviewResponse } from '../shared/messages';
import type { ExportFormat, ExtractionProgress } from '../shared/types';
import { loadSettings, saveSettings } from '../shared/storage';
import type { BrowserTab } from '../shared/browser-api';
import { getBrowserApi } from '../shared/utilities';
import { classifyOperationFailure, createOperationId, errorMessage, traceOperation } from '../shared/operation';

const api = getBrowserApi()!;

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function show(id: string) { el(id).classList.remove('hidden'); }
function hide(id: string) { el(id).classList.add('hidden'); }
function setText(id: string, text: string) { el(id).textContent = text; }

let isExtracting = false;
let activeOperationId: string | null = null;

async function getActiveTab(): Promise<BrowserTab | null> {
  const tabs = await api.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ?? null;
}

async function sendToContent<T>(tabId: number, msg: Record<string, unknown>): Promise<T | null> {
  try {
    return (await api.tabs.sendMessage(tabId, msg)) as T;
  } catch {
    return null;
  }
}

function showError(text: string) {
  setText('error-text', text);
  show('error-banner');
  hide('detection-banner');
}

function showDetecting(text: string) {
  setText('detection-text', text);
  show('detection-banner');
  hide('error-banner');
}

function updateProgress(progress: ExtractionProgress) {
  show('progress-row');
  el<HTMLDivElement>('progress-bar').style.width = `${progress.percent}%`;
  setText('progress-text', progress.message);
}

async function init() {
  const settings = await loadSettings();
  el<HTMLSelectElement>('format-select').value = settings.defaultFormat;

  const tab = await getActiveTab();
  if (!tab?.id || !tab.url) {
    showError('Could not access the current tab.');
    return;
  }

  if (!tab.url.startsWith('http')) {
    el('unsupported-notice').classList.remove('hidden');
    return;
  }

  showDetecting('Detecting platform…');

  const detResp = await sendToContent<DetectPlatformResponse>(tab.id, { type: 'DETECT_PLATFORM' });
  if (!detResp) {
    hide('detection-banner');
    el('unsupported-notice').classList.remove('hidden');
    return;
  }

  if (!detResp.ok || !detResp.detection) {
    showError('Detection failed. Please reload the page and try again.');
    return;
  }

  hide('detection-banner');
  const det = detResp.detection;

  if (!det.supported) {
    show('unsupported-notice');
    return;
  }

  setText('platform-name', det.platformName);
  setText('conv-title', det.conversationTitle || 'Untitled');
  setText('msg-count', det.messageCount != null ? String(det.messageCount) : '—');
  show('platform-info');
  show('format-row');
  show('actions');
}

el('btn-preview').addEventListener('click', async () => {
  await extractAndOpenPreview(false);
});

el('btn-quick-export').addEventListener('click', async () => {
  // Open a compact, export-ready selector. All messages start selected.
  await extractAndOpenPreview(true);
});

el('btn-cancel').addEventListener('click', async () => {
  if (activeOperationId) {
    traceOperation(activeOperationId, 'cancel_request', 'started');
    try {
      await api.runtime.sendMessage({ type: 'CANCEL_EXPORT', operationId: activeOperationId });
    } catch (error) {
      showError(`${classifyOperationFailure(error)}: ${errorMessage(error)}`);
    }
  }
  activeOperationId = null;
  isExtracting = false;
  hide('progress-row');
  hide('cancelling-row');
  show('actions');
});

el('btn-settings').addEventListener('click', () => {
  api.runtime.sendMessage({ type: 'OPEN_SETTINGS' });
});

el('format-select').addEventListener('change', async () => {
  const settings = await loadSettings();
  settings.defaultFormat = el<HTMLSelectElement>('format-select').value as ExportFormat;
  await saveSettings(settings);
});

async function extractAndOpenPreview(quickSelection: boolean) {
  if (isExtracting) return;
  isExtracting = true;
  hide('actions');
  hide('error-banner');
  show('progress-row');
  show('cancelling-row');

  const tab = await getActiveTab();
  if (!tab?.id || !tab.url) {
    showError('No active tab found.');
    isExtracting = false;
    return;
  }
  const operationId = createOperationId();
  activeOperationId = operationId;
  const startedAt = performance.now();
  traceOperation(operationId, 'export_request', 'started', { tabId: tab.id, quickSelection });

  // Listen for progress updates
  const progressListener = (message: unknown) => {
    const msg = message as Record<string, unknown>;
    if (msg.type === 'EXTRACTION_PROGRESS' && msg.operationId === operationId) {
      updateProgress(msg.progress as ExtractionProgress);
    }
  };
  api.runtime.onMessage.addListener(progressListener);
  let closePopup = false;
  try {
    const response = await api.runtime.sendMessage({
      type: 'START_EXPORT', operationId, tabId: tab.id, tabUrl: tab.url!, quickSelection,
    }) as OpenPreviewResponse;
    if (!response?.ok) {
      throw new Error(response?.error || 'Export did not complete.');
    }
    traceOperation(operationId, 'export_request', 'completed', { durationMs: Math.round(performance.now() - startedAt) });
    closePopup = true;
  } catch (error) {
    const category = classifyOperationFailure(error);
    traceOperation(operationId, 'export_request', category === 'USER_CANCELLED' ? 'cancelled' : 'failed', {
      durationMs: Math.round(performance.now() - startedAt), category,
      errorName: error instanceof Error ? error.name : 'NonError',
    });
    showError(`${category}: ${errorMessage(error)}`);
    hide('progress-row');
    show('actions');
  } finally {
    api.runtime.onMessage.removeListener(progressListener);
    if (activeOperationId === operationId) activeOperationId = null;
    isExtracting = false;
    hide('cancelling-row');
  }
  if (closePopup) window.close();
}

init().catch((err) => showError(String(err)));
