export interface BrowserTab {
  id?: number;
  url?: string;
  title?: string;
}

export interface BrowserApi {
  runtime: {
    id?: string;
    getURL(path: string): string;
    getManifest(): { action?: { default_popup?: string } };
    sendMessage(message: unknown): Promise<unknown>;
    openOptionsPage(): Promise<void>;
    onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: unknown,
          sendResponse: (response?: unknown) => void
        ) => boolean | void
      ): void;
      removeListener(
        listener: (
          message: unknown,
          sender: unknown,
          sendResponse: (response?: unknown) => void
        ) => boolean | void
      ): void;
    };
    onInstalled: {
      addListener(listener: () => void): void;
    };
  };
  tabs: {
    create(props: { url: string }): Promise<BrowserTab>;
    get(tabId: number): Promise<BrowserTab>;
    query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<BrowserTab[]>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
  };
  downloads: {
    download(options: { url: string; filename?: string; saveAs?: boolean }): Promise<number>;
    cancel(downloadId: number): Promise<void>;
    search(query: { id: number }): Promise<Array<{ id: number; state?: 'in_progress' | 'complete' | 'interrupted'; error?: string }>>;
    onChanged?: {
      addListener(listener: (delta: { id: number; state?: { current?: 'in_progress' | 'complete' | 'interrupted' }; error?: { current?: string } }) => void): void;
      removeListener(listener: (delta: { id: number; state?: { current?: 'in_progress' | 'complete' | 'interrupted'; old?: 'in_progress' | 'complete' | 'interrupted' }; error?: { current?: string } }) => void): void;
    };
  };
  storage?: {
    local?: {
      get(keys: string | string[] | Record<string, unknown>): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    session?: {
      get(keys: string | string[] | Record<string, unknown>): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    };
  };
}
