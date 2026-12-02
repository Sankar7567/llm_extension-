import { afterEach, describe, expect, it, vi } from 'vitest';

describe('background preview job lifecycle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('keeps a preview conversation in session storage and removes it when cleared', async () => {
    const values: Record<string, unknown> = {};
    let listener: ((message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void) | undefined;
    const api = {
      runtime: {
        getURL: (path: string) => `moz-extension://test/${path}`,
        getManifest: () => ({ action: { default_popup: 'dist/popup/popup.html' } }),
        onMessage: { addListener: (fn: typeof listener) => { listener = fn; }, removeListener: vi.fn() },
        onInstalled: { addListener: vi.fn() },
        sendMessage: vi.fn(),
        openOptionsPage: vi.fn(),
      },
      tabs: {
        create: vi.fn(async ({ url }: { url: string }) => ({ id: 1, url })),
        get: vi.fn(async () => ({ id: 1, url: 'https://chatgpt.com/c/test' })),
        query: vi.fn(async () => []),
        sendMessage: vi.fn(),
      },
      downloads: { download: vi.fn(), search: vi.fn(), cancel: vi.fn(), onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
      storage: {
        session: {
          set: vi.fn(async (items: Record<string, unknown>) => Object.assign(values, items)),
          get: vi.fn(async (key: string) => Object.hasOwn(values, key) ? { [key]: values[key] } : {}),
          remove: vi.fn(async (key: string) => { delete values[key]; }),
        },
      },
    };
    vi.stubGlobal('browser', api);
    await import('../../src/background/background');
    if (!listener) throw new Error('Background message listener was not registered');

    const conversation = { id: 'conversation-1', messages: [{ id: 'm1' }] };
    const request = (message: unknown) => new Promise<Record<string, unknown>>((resolve) => {
      const keepChannelOpen = listener!(message, {}, (response) => resolve(response as Record<string, unknown>));
      expect(keepChannelOpen).toBe(true);
    });

    const opened = await request({ type: 'OPEN_PREVIEW', conversation });
    expect(opened.ok).toBe(true);
    expect(api.tabs.create).toHaveBeenCalledWith({
      url: expect.stringMatching(/^moz-extension:\/\/test\/dist\/preview\/preview\.html\?job=/),
    });

    const jobId = String(opened.jobId);
    const loaded = await request({ type: 'GET_ACTIVE_PREVIEW_JOB', jobId });
    expect(loaded).toEqual({ ok: true, data: JSON.stringify(conversation) });

    const cleared = await request({ type: 'CLEAR_PREVIEW_JOB', jobId });
    expect(cleared).toEqual({ ok: true });
    expect(await request({ type: 'GET_ACTIVE_PREVIEW_JOB', jobId })).toEqual({ ok: false, data: null });
  });

  it('uses package-relative paths when the packaged manifest has no dist prefix', async () => {
    let listener: ((message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void) | undefined;
    const tabsCreate = vi.fn(async ({ url }: { url: string }) => ({ id: 1, url }));
    const api = {
      runtime: {
        getURL: (path: string) => `moz-extension://test/${path}`,
        getManifest: () => ({ action: { default_popup: 'popup/popup.html' } }),
        onMessage: { addListener: (fn: typeof listener) => { listener = fn; }, removeListener: vi.fn() },
        onInstalled: { addListener: vi.fn() },
        sendMessage: vi.fn(),
        openOptionsPage: vi.fn(),
      },
      tabs: { create: tabsCreate, get: vi.fn(async () => ({ id: 1, url: 'https://chatgpt.com/c/test' })), query: vi.fn(async () => []), sendMessage: vi.fn() },
      downloads: { download: vi.fn(), search: vi.fn(), cancel: vi.fn(), onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
      storage: { session: { set: vi.fn(async () => {}), get: vi.fn(), remove: vi.fn() } },
    };
    vi.stubGlobal('browser', api);
    await import('../../src/background/background');
    if (!listener) throw new Error('Background message listener was not registered');

    await new Promise<void>((resolve, reject) => {
      const keepChannelOpen = listener!({ type: 'OPEN_PREVIEW', conversation: { id: 'c1', messages: [] } }, {}, (response) => {
        if ((response as { ok?: boolean })?.ok) resolve();
        else reject(new Error((response as { error?: string })?.error || 'Preview failed'));
      });
      expect(keepChannelOpen).toBe(true);
    });

    expect(tabsCreate).toHaveBeenCalledWith({
      url: expect.stringMatching(/^moz-extension:\/\/test\/preview\/preview\.html\?job=/),
    });
  });

  it('owns extraction through preview creation in the background under one operation ID', async () => {
    let listener: ((message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void) | undefined;
    const conversation = { id: 'conversation-1', messages: [{ id: 'm1' }] };
    const tabsCreate = vi.fn(async ({ url }: { url: string }) => ({ id: 8, url }));
    const tabsSendMessage = vi.fn(async (_tabId: number, message: { type: string }) => {
      expect(message).toEqual({ type: 'EXTRACT_CONVERSATION', operationId: 'op_test_123', options: { scrollHistory: true } });
      return { ok: true, conversation };
    });
    const values: Record<string, unknown> = {};
    const api = {
      runtime: {
        getURL: (path: string) => `moz-extension://test/${path}`,
        getManifest: () => ({ action: { default_popup: 'popup/popup.html' } }),
        onMessage: { addListener: (fn: typeof listener) => { listener = fn; }, removeListener: vi.fn() },
        onInstalled: { addListener: vi.fn() },
        sendMessage: vi.fn(), openOptionsPage: vi.fn(),
      },
      tabs: {
        create: tabsCreate, get: vi.fn(async () => ({ id: 5, url: 'https://chatgpt.com/c/test' })),
        query: vi.fn(async () => []), sendMessage: tabsSendMessage,
      },
      downloads: { download: vi.fn(), search: vi.fn(), cancel: vi.fn(), onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
      storage: { session: {
        set: vi.fn(async (items: Record<string, unknown>) => Object.assign(values, items)),
        get: vi.fn(), remove: vi.fn(),
      } },
    };
    vi.stubGlobal('browser', api);
    await import('../../src/background/background');
    if (!listener) throw new Error('Background message listener was not registered');

    const response = await new Promise<Record<string, unknown>>((resolve) => {
      const keepChannelOpen = listener!({
        type: 'START_EXPORT', operationId: 'op_test_123', tabId: 5,
        tabUrl: 'https://chatgpt.com/c/test', quickSelection: true,
      }, {}, (result) => resolve(result as Record<string, unknown>));
      expect(keepChannelOpen).toBe(true);
    });

    expect(response.ok).toBe(true);
    expect(tabsSendMessage).toHaveBeenCalledTimes(1);
    expect(tabsCreate.mock.calls[0]?.[0].url).toContain('op=op_test_123');
    expect(tabsCreate.mock.calls[0]?.[0].url).toContain('quick=1');
  });

  it('creates the download URL in the background and keeps it until Firefox completes', async () => {
    let listener: ((message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void) | undefined;
    const revoke = vi.fn();
    const OriginalURL = URL;
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:background-file');
    class MockURL extends OriginalURL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = revoke;
    }
    const download = vi.fn(async () => 42);
    const search = vi.fn(async () => [{ id: 42, state: 'complete' as const }]);
    const api = {
      runtime: {
        getURL: (path: string) => `moz-extension://test/${path}`,
        getManifest: () => ({ action: { default_popup: 'popup/popup.html' } }),
        onMessage: { addListener: (fn: typeof listener) => { listener = fn; }, removeListener: vi.fn() },
        onInstalled: { addListener: vi.fn() },
        sendMessage: vi.fn(),
        openOptionsPage: vi.fn(),
      },
      tabs: { create: vi.fn(), get: vi.fn(async () => ({ id: 1, url: 'https://chatgpt.com/c/test' })), query: vi.fn(async () => []), sendMessage: vi.fn() },
      downloads: { download, search, cancel: vi.fn(), onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
      storage: { session: { set: vi.fn(), get: vi.fn(), remove: vi.fn() } },
    };
    vi.stubGlobal('browser', api);
    vi.stubGlobal('URL', MockURL);
    await import('../../src/background/background');
    if (!listener) throw new Error('Background message listener was not registered');

    const response = await new Promise<Record<string, unknown>>((resolve) => {
      const keepChannelOpen = listener!({
        type: 'DOWNLOAD_GENERATED_FILE', bytesBase64: 'ZmlsZSBib2R5', mimeType: 'text/plain', filename: 'result.txt',
      }, {}, (result) => resolve(result as Record<string, unknown>));
      expect(keepChannelOpen).toBe(true);
    });

    expect(response).toEqual({ ok: true });
    expect(download).toHaveBeenCalledWith({ url: 'blob:background-file', filename: 'result.txt', saveAs: false });
    const fileBlob = createObjectURL.mock.calls[0]?.[0];
    expect(fileBlob).toBeInstanceOf(Blob);
    expect(await fileBlob?.text()).toBe('file body');
    expect(search).toHaveBeenCalledWith({ id: 42 });
    expect(revoke).toHaveBeenCalledWith('blob:background-file');
  });

  it('returns Firefox download aborts to the preview and always releases the URL', async () => {
    let listener: ((message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void) | undefined;
    const revoke = vi.fn();
    const OriginalURL = URL;
    class MockURL extends OriginalURL {
      static createObjectURL = vi.fn((_blob: Blob) => 'blob:aborted-file');
      static revokeObjectURL = revoke;
    }
    const api = {
      runtime: {
        getURL: (path: string) => `moz-extension://test/${path}`,
        getManifest: () => ({ action: { default_popup: 'popup/popup.html' } }),
        onMessage: { addListener: (fn: typeof listener) => { listener = fn; }, removeListener: vi.fn() },
        onInstalled: { addListener: vi.fn() },
        sendMessage: vi.fn(),
        openOptionsPage: vi.fn(),
      },
      tabs: { create: vi.fn(), query: vi.fn(async () => []), sendMessage: vi.fn() },
      downloads: {
        download: vi.fn(async () => { throw new Error('The operation was aborted'); }),
        search: vi.fn(), cancel: vi.fn(), onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
      },
      storage: { session: { set: vi.fn(), get: vi.fn(), remove: vi.fn() } },
    };
    vi.stubGlobal('browser', api);
    vi.stubGlobal('URL', MockURL);
    await import('../../src/background/background');
    if (!listener) throw new Error('Background message listener was not registered');

    const response = await new Promise<Record<string, unknown>>((resolve) => {
      const keepChannelOpen = listener!({
        type: 'DOWNLOAD_GENERATED_FILE', bytesBase64: 'ZmlsZSBib2R5', mimeType: 'text/plain', filename: 'result.txt',
      }, {}, (result) => resolve(result as Record<string, unknown>));
      expect(keepChannelOpen).toBe(true);
    });

    expect(response).toEqual({ ok: false, error: 'downloads.download: The operation was aborted' });
    expect(revoke).toHaveBeenCalledWith('blob:aborted-file');
  });
});
