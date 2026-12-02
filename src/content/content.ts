import { detectCurrentPlatform, extractConversationFromDocument } from '../core/extractor';
import { ProgressManager } from '../core/progress-manager';
import type { ExtractConversationResponse, DetectPlatformResponse } from '../shared/messages';
import { loadSettings } from '../shared/storage';
import { getBrowserApi } from '../shared/utilities';
import { classifyOperationFailure, createOperationId, errorMessage, traceOperation } from '../shared/operation';

const api = getBrowserApi()!;

const activeProgressManagers = new Map<string, ProgressManager>();
let overlayInjected = false;

/** Inject the floating export button overlay */
function injectOverlay() {
  if (overlayInjected || document.getElementById('uace-overlay-btn')) return;
  overlayInjected = true;

  const btn = document.createElement('button');
  btn.id = 'uace-overlay-btn';
  btn.setAttribute('aria-label', 'Export AI Conversation');
  btn.setAttribute('title', 'Export this conversation');
  btn.innerHTML = `
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
      <polyline points="7 10 12 15 17 10"/>
      <line x1="12" y1="15" x2="12" y2="3"/>
    </svg>
    <span class="uace-btn-label">Export</span>`;
  document.body.appendChild(btn);

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.querySelector('.uace-btn-label')!.textContent = 'Extracting…';
    const operationId = createOperationId();
    const startedAt = performance.now();
    traceOperation(operationId, 'content_extraction', 'started', { owner: 'content-script' });
    try {
      const settings = await loadSettings();
      const pm = new ProgressManager();
      activeProgressManagers.set(operationId, pm);
      const conv = await extractConversationFromDocument(document, location.href, settings, {
        scrollHistory: true,
        progress: pm,
      });
      traceOperation(operationId, 'content_extraction', 'completed', { durationMs: Math.round(performance.now() - startedAt), messageCount: conv.messages.length });
      const response = await api.runtime.sendMessage({ type: 'OPEN_PREVIEW', operationId, conversation: conv }) as { ok?: boolean; error?: string };
      if (!response?.ok) throw new Error(response?.error || 'Could not open the preview.');
    } catch (err) {
      traceOperation(operationId, 'content_extraction_or_preview', 'failed', {
        durationMs: Math.round(performance.now() - startedAt), category: classifyOperationFailure(err),
        errorName: err instanceof Error ? err.name : 'NonError',
      });
      alert(`Export failed: ${classifyOperationFailure(err)}: ${errorMessage(err)}`);
    } finally {
      activeProgressManagers.delete(operationId);
      btn.disabled = false;
      btn.querySelector('.uace-btn-label')!.textContent = 'Export';
    }
  });
}

/** Listen for messages from popup / background */
api.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const msg = message as Record<string, unknown>;
  if (!msg || typeof msg.type !== 'string') return false;

  switch (msg.type) {
    case 'DETECT_PLATFORM': {
      const detection = detectCurrentPlatform(document, location.href);
      const resp: DetectPlatformResponse = { ok: true, detection };
      sendResponse(resp);
      return false;
    }

    case 'EXTRACT_CONVERSATION': {
      const opts = (msg.options || {}) as { scrollHistory?: boolean };
      const operationId = typeof msg.operationId === 'string' ? msg.operationId : createOperationId();
      const startedAt = performance.now();
      const pm = new ProgressManager();
      activeProgressManagers.set(operationId, pm);
      let responseSent = false;
      const respond = (response: unknown) => {
        if (responseSent) return;
        responseSent = true;
        sendResponse(response);
      };
      void (async () => {
        try {
          const settings = await loadSettings();
          // Forward progress events to popup
          pm.subscribe((progress) => {
            api.runtime.sendMessage({ type: 'EXTRACTION_PROGRESS', operationId, progress }).catch((error) => {
              console.debug('Popup is no longer listening for extraction progress.', error);
            });
          });

          traceOperation(operationId, 'content_extraction', 'started', { owner: 'content-script', urlOrigin: location.origin });
          const conv = await extractConversationFromDocument(document, location.href, settings, {
            scrollHistory: opts.scrollHistory ?? true,
            progress: pm,
          });
          traceOperation(operationId, 'content_extraction', 'completed', {
            durationMs: Math.round(performance.now() - startedAt), messageCount: conv.messages.length,
          });
          respond({ ok: true, conversation: conv } satisfies ExtractConversationResponse);
        } catch (err) {
          const category = classifyOperationFailure(err);
          traceOperation(operationId, 'content_extraction', category === 'USER_CANCELLED' ? 'cancelled' : 'failed', {
            durationMs: Math.round(performance.now() - startedAt), category,
            errorName: err instanceof Error ? err.name : 'NonError',
          });
          respond({ ok: false, error: `${category}: ${errorMessage(err)}` } satisfies ExtractConversationResponse);
        } finally {
          activeProgressManagers.delete(operationId);
        }
      })();
      return true; // async
    }

    case 'CANCEL_EXTRACTION': {
      if (typeof msg.operationId === 'string') activeProgressManagers.get(msg.operationId)?.cancel();
      else for (const manager of activeProgressManagers.values()) manager.cancel();
      sendResponse({ ok: true });
      return false;
    }

    default:
      return false;
  }
});

/** Init: detect platform and optionally inject overlay */
async function init() {
  const settings = await loadSettings();
  if (!settings.showInPageButton) return;

  const detection = detectCurrentPlatform(document, location.href);
  if (detection.supported && settings.enabledPlatforms[detection.platform]) {
    // Wait a moment for dynamic SPAs to stabilise
    setTimeout(injectOverlay, 1200);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
