import type { DetectPlatformResponse, ExtractConversationResponse } from '../shared/messages';
import type { ExportFormat, ExtractionProgress, UniversalConversation } from '../shared/types';
import { loadSettings, saveSettings } from '../shared/storage';
import type { BrowserTab } from '../shared/browser-api';
import { getBrowserApi } from '../shared/utilities';

const api = getBrowserApi()!;

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function show(id: string) { el(id).classList.remove('hidden'); }
function hide(id: string) { el(id).classList.add('hidden'); }
function setText(id: string, text: string) { el(id).textContent = text; }

let currentConversation: UniversalConversation | null = null;
let isExtracting = false;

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
  await extractAndOpenPreview(true);
});

el('btn-quick-export').addEventListener('click', async () => {
  await extractAndQuickExport();
});

el('btn-cancel').addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (tab?.id) {
    await sendToContent(tab.id, { type: 'CANCEL_EXTRACTION' });
  }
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

async function extractAndOpenPreview(openPreview: boolean) {
  if (isExtracting) return;
  isExtracting = true;
  hide('actions');
  hide('error-banner');
  show('progress-row');
  show('cancelling-row');

  const tab = await getActiveTab();
  if (!tab?.id) {
    showError('No active tab found.');
    isExtracting = false;
    return;
  }

  // Listen for progress updates
  const progressListener = (message: unknown) => {
    const msg = message as Record<string, unknown>;
    if (msg.type === 'EXTRACTION_PROGRESS') {
      updateProgress(msg.progress as ExtractionProgress);
    }
  };
  api.runtime.onMessage.addListener(progressListener);

  const resp = await sendToContent<ExtractConversationResponse>(tab.id, {
    type: 'EXTRACT_CONVERSATION',
    options: { scrollHistory: false },
  });

  api.runtime.onMessage.removeListener(progressListener);
  isExtracting = false;
  hide('cancelling-row');

  if (!resp || !resp.ok || !resp.conversation) {
    showError(resp?.error || 'Extraction failed. Please try again.');
    hide('progress-row');
    show('actions');
    return;
  }

  currentConversation = resp.conversation;
  updateProgress({ stage: 'done', percent: 100, message: `Extracted ${currentConversation.messages.length} messages.` });

  if (openPreview) {
    await api.runtime.sendMessage({ type: 'OPEN_PREVIEW', conversation: currentConversation });
    window.close();
  } else {
    show('actions');
  }
}

async function extractAndQuickExport() {
  if (isExtracting) return;

  if (currentConversation) {
    await quickDownload(currentConversation);
    return;
  }

  isExtracting = true;
  hide('actions');
  hide('error-banner');
  show('progress-row');
  show('cancelling-row');

  const tab = await getActiveTab();
  if (!tab?.id) {
    showError('No active tab found.');
    isExtracting = false;
    return;
  }

  const progressListener = (message: unknown) => {
    const msg = message as Record<string, unknown>;
    if (msg.type === 'EXTRACTION_PROGRESS') {
      updateProgress(msg.progress as ExtractionProgress);
    }
  };
  api.runtime.onMessage.addListener(progressListener);

  const resp = await sendToContent<ExtractConversationResponse>(tab.id, {
    type: 'EXTRACT_CONVERSATION',
    options: { scrollHistory: false },
  });

  api.runtime.onMessage.removeListener(progressListener);
  isExtracting = false;
  hide('cancelling-row');

  if (!resp?.ok || !resp.conversation) {
    showError(resp?.error || 'Extraction failed.');
    hide('progress-row');
    show('actions');
    return;
  }

  currentConversation = resp.conversation;
  await quickDownload(currentConversation);
}

async function quickDownload(conv: UniversalConversation) {
  const format = el<HTMLSelectElement>('format-select').value as ExportFormat;
  updateProgress({ stage: 'done', percent: 100, message: 'Exporting…' });

  try {
    const { runExport } = await import('../exporters/index.js');
    const settings = await loadSettings();
    const result = await runExport({
      conversation: conv,
      format,
      settings,
      selectionMode: 'all',
    });

    const data = result.isBinary
      ? new Blob([new Uint8Array(result.data as Uint8Array)], { type: result.mimeType })
      : new Blob([result.data as string], { type: result.mimeType });

    const url = URL.createObjectURL(data);
    await api.downloads.download({ url, filename: result.filename, saveAs: false });
    URL.revokeObjectURL(url);
    setText('progress-text', '✓ Downloaded!');
    setTimeout(() => {
      hide('progress-row');
      show('actions');
    }, 1500);
  } catch (err) {
    showError(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    hide('progress-row');
    show('actions');
  }
}

init().catch((err) => showError(String(err)));
