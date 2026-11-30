import { detectCurrentPlatform, extractConversationFromDocument } from '../core/extractor';
import { ProgressManager } from '../core/progress-manager';
import type { ExtractConversationResponse, DetectPlatformResponse } from '../shared/messages';
import { loadSettings } from '../shared/storage';
import { getBrowserApi } from '../shared/utilities';

const api = getBrowserApi()!;

let currentProgressManager: ProgressManager | null = null;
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
    try {
      const settings = await loadSettings();
      const pm = new ProgressManager();
      currentProgressManager = pm;
      const conv = await extractConversationFromDocument(document, location.href, settings, {
        scrollHistory: false,
        progress: pm,
      });
      await api.runtime.sendMessage({ type: 'OPEN_PREVIEW', conversation: conv });
    } catch (err) {
      alert(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      btn.disabled = false;
      btn.querySelector('.uace-btn-label')!.textContent = 'Export';
      currentProgressManager = null;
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
      loadSettings().then((settings) => {
        const pm = new ProgressManager();
        currentProgressManager = pm;

        // Forward progress events to popup
        pm.subscribe((progress) => {
          api.runtime.sendMessage({ type: 'EXTRACTION_PROGRESS', progress }).catch(() => {});
        });

        extractConversationFromDocument(document, location.href, settings, {
          scrollHistory: opts.scrollHistory ?? false,
          progress: pm,
        })
          .then((conv) => {
            const resp: ExtractConversationResponse = { ok: true, conversation: conv };
            sendResponse(resp);
          })
          .catch((err) => {
            const resp: ExtractConversationResponse = {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            };
            sendResponse(resp);
          })
          .finally(() => {
            currentProgressManager = null;
          });
      });
      return true; // async
    }

    case 'CANCEL_EXTRACTION': {
      currentProgressManager?.cancel();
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
