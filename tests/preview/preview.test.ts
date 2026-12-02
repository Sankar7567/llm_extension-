import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { createUniversalConversation } from '../../src/core/conversation-model';
import type { UniversalConversation } from '../../src/shared/types';

const mocks = vi.hoisted(() => ({ runExport: vi.fn(), downloadBlob: vi.fn() }));
vi.mock('../../src/exporters/index.js', () => ({ runExport: mocks.runExport }));
vi.mock('../../src/shared/download', () => ({ downloadBlob: mocks.downloadBlob }));

const conversation: UniversalConversation = createUniversalConversation({
  title: 'Preview download test',
  platform: 'chatgpt',
  platformName: 'ChatGPT',
  sourceUrl: 'https://chatgpt.com/c/test',
  messages: [
    { id: 'm1', role: 'user', sequence: 1, rawText: 'Question', blocks: [{ type: 'paragraph', text: 'Question' }], citations: [], attachments: [] },
    { id: 'm2', role: 'assistant', sequence: 2, rawText: 'Answer', blocks: [{ type: 'paragraph', text: 'Answer' }], citations: [], attachments: [] },
  ],
  warnings: [{ code: 'VIRTUALIZED_LIST', message: 'Some older messages may not be loaded.' }],
});

describe('preview export workflow', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.clearAllMocks();
  });

  beforeEach(async () => {
    const html = await readFile(`${process.cwd()}/src/preview/preview.html`, 'utf8');
    document.documentElement.innerHTML = html.replace(/<script[^>]*><\/script>/, '');
    history.replaceState({}, '', '?job=preview-test&quick=1');
    mocks.runExport.mockResolvedValue({ isBinary: false, data: 'exported content', mimeType: 'text/plain', filename: 'conversation.txt' });
    mocks.downloadBlob.mockResolvedValue(undefined);
    vi.stubGlobal('browser', {
      runtime: {
        getURL: (path: string) => `moz-extension://test/${path}`,
        sendMessage: vi.fn(async (message: { type: string }) => {
          if (message.type === 'GET_ACTIVE_PREVIEW_JOB') return { ok: true, data: JSON.stringify(conversation) };
          if (message.type === 'CLEAR_PREVIEW_JOB') return { ok: true };
          return { ok: false };
        }),
      },
      storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) } },
    });
    await import('../../src/preview/preview');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('downloads from the preview and starts with every message selected', async () => {
    expect(document.getElementById('preview-content')?.classList.contains('hidden')).toBe(false);
    expect(document.body.classList.contains('quick-export')).toBe(true);
    expect(document.querySelector('.quick-export-hint')?.textContent).toContain('all messages are selected');
    expect(document.querySelector<HTMLSelectElement>('#select-mode')?.value).toBe('selected');
    expect([...document.querySelectorAll<HTMLInputElement>('.select-checkbox')].every((checkbox) => checkbox.checked)).toBe(true);
    expect(document.querySelector('.sidebar #warnings-panel')).toBeNull();
    expect(document.querySelector('#preview-content #warnings-panel')?.hasAttribute('open')).toBe(false);

    const lastCheckbox = document.querySelectorAll<HTMLInputElement>('.select-checkbox')[1];
    lastCheckbox.checked = false;
    lastCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('btn-export')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mocks.runExport).toHaveBeenCalledWith(expect.objectContaining({
      selectionMode: 'selected',
      selectedMessageIds: ['m1'],
    }));
    expect(mocks.downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'conversation.txt', expect.any(Function), expect.stringMatching(/^op_/));
    expect(document.getElementById('export-progress-text')?.textContent).toContain('Saved as conversation.txt');
  });

  it('shows download failures in the preview instead of leaving the user waiting', async () => {
    mocks.downloadBlob.mockRejectedValueOnce(new Error('FILE_FAILED'));
    document.getElementById('btn-export')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.getElementById('export-progress-text')?.textContent).toMatch(/^Error during download \(operation op_.+\): DOWNLOAD_FAILED: FILE_FAILED$/);
    expect(document.getElementById('export-progress')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('btn-export')?.hasAttribute('disabled')).toBe(false);
  });

  it('preserves Firefox aborts as unknown aborts instead of mislabeling them as PDF failures', async () => {
    mocks.downloadBlob.mockRejectedValueOnce(new DOMException('The operation was aborted', 'AbortError'));
    document.getElementById('btn-export')?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.getElementById('export-progress-text')?.textContent).toMatch(/^Error during download \(operation op_.+\): UNKNOWN_ABORT: The operation was aborted$/);
    expect(document.getElementById('export-progress')?.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('btn-export')?.hasAttribute('disabled')).toBe(false);
  });
});
