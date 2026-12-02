import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('popup initialization', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('shows startup status immediately and renders controls after platform detection', async () => {
    const html = await readFile(`${process.cwd()}/src/popup/popup.html`, 'utf8');
    document.documentElement.innerHTML = html.replace(/<script[^>]*><\/script>/, '');
    const browserApi = {
      runtime: {
        id: 'test-extension',
        getURL: (path: string) => `moz-extension://test/${path}`,
        sendMessage: vi.fn(async () => ({ ok: true, jobId: 'job-1' })),
        openOptionsPage: vi.fn(async () => undefined),
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        onInstalled: { addListener: vi.fn() },
      },
      tabs: {
        query: vi.fn(async () => [{ id: 5, url: 'https://chatgpt.com/c/test', title: 'Test conversation' }]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          detection: { supported: true, platform: 'chatgpt', platformName: 'ChatGPT', conversationTitle: 'Test conversation', messageCount: 2 },
        })),
        create: vi.fn(async () => ({ id: 6 })),
      },
      downloads: { download: vi.fn(async () => 1) },
      storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } },
    };
    vi.stubGlobal('browser', browserApi);

    expect(document.getElementById('detection-banner')?.classList.contains('hidden')).toBe(false);
    await import('../../src/popup/popup');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.getElementById('platform-name')?.textContent).toBe('ChatGPT');
    expect(document.getElementById('format-row')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('actions')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('unsupported-notice')?.classList.contains('hidden')).toBe(true);

    document.getElementById('btn-quick-export')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(browserApi.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'START_EXPORT', tabId: 5, tabUrl: 'https://chatgpt.com/c/test', quickSelection: true,
      operationId: expect.stringMatching(/^op_/),
    }));
  });
});
