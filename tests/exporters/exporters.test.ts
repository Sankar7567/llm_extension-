import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createUniversalConversation } from '../../src/core/conversation-model';
import { runExport } from '../../src/exporters';
import { ChatGPTAdapter } from '../../src/adapters/chatgpt';
import { DEFAULT_SETTINGS } from '../../src/shared/storage';
import type { ExportFormat } from '../../src/shared/types';

// 1x1 transparent PNG base64
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const sampleConv = createUniversalConversation({
  title: 'Quantum & Code Notes',
  platform: 'chatgpt',
  platformName: 'ChatGPT',
  sourceUrl: 'https://chatgpt.com/c/test-1',
  messages: [
    {
      id: 'm1',
      role: 'user',
      sequence: 1,
      rawText: 'Show me code, table, math, and image.',
      citations: [],
      attachments: [],
      blocks: [
        { type: 'paragraph', text: 'Show me code, table, math, and image.' },
      ],
    },
    {
      id: 'm2',
      role: 'assistant',
      sequence: 2,
      rawText: 'Sure! Here are all elements.',
      citations: [{ id: 'c1', index: 1, title: 'Docs', url: 'https://example.com/docs' }],
      attachments: [{ type: 'attachment', name: 'notes.txt' }],
      blocks: [
        { type: 'heading', level: 2, text: 'Summary' },
        { type: 'paragraph', text: 'Here is inline formatting.', runs: [{ text: 'Here is ' }, { text: 'bold', bold: true }, { text: ' text.' }] },
        { type: 'code', language: 'ts', code: 'const x: number = 42;' },
        { type: 'table', headers: ['Name', 'Value'], rows: [['Alpha', '100'], ['Beta', '200']] },
        { type: 'math', latex: 'E = mc^2', displayMode: true },
        { type: 'ordered_list', start: 1, items: [{ type: 'list_item', text: 'Step one' }] },
        { type: 'image', id: 'img1', src: TINY_PNG, dataUrl: TINY_PNG, alt: 'Tiny diagram', status: 'embedded', metadata: { sourceType: 'diagram', mimeType: 'image/png' } },
      ],
    },
  ],
  warnings: [{ code: 'IMAGE_FETCH_FAILED', message: 'One external image could not be fetched.' }],
});

const nativeFetch = globalThis.fetch;
beforeAll(() => {
  vi.stubGlobal('browser', { runtime: { getURL: (path: string) => `moz-extension://test/${path}` } });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof URL ? input : new URL(String(input));
    if (url.protocol === 'moz-extension:') {
      const bytes = await readFile(`${process.cwd()}/src/${url.pathname.replace(/^\//, '')}`);
      return new Response(bytes, { status: 200 });
    }
    return nativeFetch(input, init);
  });
});
afterAll(() => vi.unstubAllGlobals());

describe('All Six Export Engines', () => {
  const formats: ExportFormat[] = ['pdf', 'markdown', 'txt', 'html', 'docx', 'json'];

  for (const format of formats) {
    it(`exports valid ${format} output`, async () => {
      const result = await runExport({
        conversation: sampleConv,
        format,
        settings: DEFAULT_SETTINGS,
        selectionMode: 'all',
      });

      expect(result.filename).toContain('ChatGPT_Quantum_&_Code_Notes');
      expect(result.data).toBeDefined();
      const bytes = result.data instanceof Uint8Array ? result.data : new TextEncoder().encode(result.data);
      expect(bytes.byteLength).toBeGreaterThan(50);

      if (format === 'pdf') {
        const header = new TextDecoder().decode(bytes.slice(0, 5));
        expect(header).toBe('%PDF-');
      } else if (format === 'docx') {
        // DOCX is a ZIP archive starting with PK
        expect(bytes[0]).toBe(0x50);
        expect(bytes[1]).toBe(0x4b);
      } else if (format === 'json') {
        const parsed = JSON.parse(new TextDecoder().decode(bytes));
        expect(parsed.title).toBe('Quantum & Code Notes');
        expect(parsed.messages).toHaveLength(2);
      } else if (format === 'markdown') {
        const md = new TextDecoder().decode(bytes);
        expect(md).toContain('## Summary');
        expect(md).toContain('```ts');
        expect(md).toContain('| Name | Value |');
      } else if (format === 'html') {
        const html = new TextDecoder().decode(bytes);
        expect(html).toContain('<!DOCTYPE html>');
        expect(html).toContain('const x: number = 42;');
        expect(html).not.toContain('<script>');
      } else if (format === 'txt') {
        const txt = new TextDecoder().decode(bytes);
        expect(txt).toContain('[USER]');
        expect(txt).toContain('[CHATGPT]');
      }
    });
  }

  it('reports which packaged font asset failed during PDF generation', async () => {
    const currentFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.protocol === 'moz-extension:') {
        throw new DOMException('The operation was aborted', 'AbortError');
      }
      return currentFetch(input, init);
    });

    try {
      await expect(runExport({
        conversation: sampleConv,
        format: 'pdf',
        settings: DEFAULT_SETTINGS,
        selectionMode: 'all',
      })).rejects.toThrow(/PDF font asset DejaVuSans\.ttf could not be loaded\. Tried .*assets\/fonts\/DejaVuSans\.ttf: fetch failed .*XHR failed/);
    } finally {
      vi.stubGlobal('fetch', currentFetch);
    }
  });

  it('uses the local XHR fallback when Firefox aborts a packaged font fetch', async () => {
    const currentFetch = globalThis.fetch;
    const currentXhr = globalThis.XMLHttpRequest;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.protocol === 'moz-extension:') throw new DOMException('The operation was aborted', 'AbortError');
      return currentFetch(input, init);
    });
    class LocalAssetXhr {
      responseType = '';
      timeout = 0;
      status = 0;
      response: ArrayBuffer | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      ontimeout: (() => void) | null = null;
      private url = '';

      open(_method: string, url: string) { this.url = url; }
      send() {
        const assetPath = new URL(this.url).pathname.replace(/^\//, '');
        void readFile(`${process.cwd()}/src/${assetPath}`).then((data) => {
          this.status = 200;
          this.response = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
          this.onload?.();
        }, () => {
          this.status = 404;
          this.onload?.();
        });
      }
    }
    vi.stubGlobal('XMLHttpRequest', LocalAssetXhr as unknown as typeof XMLHttpRequest);

    try {
      const result = await runExport({
        conversation: sampleConv,
        format: 'pdf',
        settings: DEFAULT_SETTINGS,
        selectionMode: 'all',
      });
      expect(new TextDecoder().decode((result.data as Uint8Array).slice(0, 5))).toBe('%PDF-');
    } finally {
      vi.stubGlobal('fetch', currentFetch);
      vi.stubGlobal('XMLHttpRequest', currentXhr);
    }
  });

  it('loads fonts from dist/assets when the extension is loaded from the project-root manifest', async () => {
    const currentFetch = globalThis.fetch;
    const currentXhr = globalThis.XMLHttpRequest;
    vi.stubGlobal('browser', { runtime: { getURL: (path: string) => `moz-extension://root-test/${path}` } });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(String(input));
      if (url.protocol === 'moz-extension:') throw new DOMException('The operation was aborted', 'AbortError');
      return currentFetch(input, init);
    });
    class ProjectRootAssetXhr {
      responseType = '';
      timeout = 0;
      status = 0;
      response: ArrayBuffer | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      ontimeout: (() => void) | null = null;
      private url = '';

      open(_method: string, url: string) { this.url = url; }
      send() {
        const assetPath = new URL(this.url).pathname.replace(/^\//, '');
        if (!assetPath.startsWith('dist/assets/fonts/')) {
          this.onerror?.();
          return;
        }
        const sourcePath = assetPath.replace(/^dist\//, '');
        void readFile(`${process.cwd()}/src/${sourcePath}`).then((data) => {
          this.status = 200;
          this.response = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
          this.onload?.();
        }, () => {
          this.status = 404;
          this.onload?.();
        });
      }
    }
    vi.stubGlobal('XMLHttpRequest', ProjectRootAssetXhr as unknown as typeof XMLHttpRequest);

    try {
      const result = await runExport({
        conversation: sampleConv,
        format: 'pdf',
        settings: DEFAULT_SETTINGS,
        selectionMode: 'all',
      });
      expect(new TextDecoder().decode((result.data as Uint8Array).slice(0, 5))).toBe('%PDF-');
    } finally {
      vi.stubGlobal('fetch', currentFetch);
      vi.stubGlobal('XMLHttpRequest', currentXhr);
      vi.stubGlobal('browser', { runtime: { getURL: (path: string) => `moz-extension://test/${path}` } });
    }
  });

  it('runs a rich ChatGPT transcript through extraction and into a valid PDF', async () => {
    const doc = new DOMParser().parseFromString(`
      <html><head><title>Integration notes - ChatGPT</title></head><body><main>
      <ol aria-label="Conversation" data-conversation-transcript>
        <li><div data-message-author-role="user" data-message-id="q1"><div data-message-content>Summarize this result. தமிழ் தமிழ்.</div></div></li>
        <li><div data-message-author-role="assistant" data-message-id="a1"><div data-message-content class="markdown">
          <h2>Result</h2><p>The value is <strong>42</strong>, with $x$ notation.</p>
          <pre><code class="language-js">const answer = 42;</code></pre>
          <ul><li>First item</li><li>Second item</li></ul>
          <table><thead><tr><th>Input</th><th>Output</th></tr></thead><tbody><tr><td>6 × 7</td><td>42</td></tr></tbody></table>
        </div></div></li>
      </ol></main></body></html>`, 'text/html');
    const conversation = await new ChatGPTAdapter().extract(doc, 'https://chatgpt.com/c/integration');
    expect(conversation.messages).toHaveLength(2);
    expect(conversation.messages[0].role).toBe('user');
    expect(conversation.messages[1].role).toBe('assistant');
    expect(conversation.messages[1].blocks.map((block) => block.type)).toEqual(expect.arrayContaining(['heading', 'code', 'unordered_list', 'table']));
    const exported = await runExport({ conversation, format: 'pdf', settings: DEFAULT_SETTINGS, selectionMode: 'all' });
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(exported.data as Uint8Array)).getPageCount()).toBeGreaterThan(0);
    expect(new TextDecoder().decode((exported.data as Uint8Array).slice(0, 5))).toBe('%PDF-');
  });

  it('exports the current role-suffixed ChatGPT layout to a valid Unicode PDF', async () => {
    const doc = new DOMParser().parseFromString(`
      <main data-thread-find-target="conversation">
        <div data-turn-key="turn-1">
          <div data-content-search-unit-key="turn-1:0:user" data-chatgpt-search-message-ids="q-new">
            <button data-user-message-bubble="true"><div dir="auto"><p>தமிழ் prompt नमस्ते</p></div></button>
          </div>
          <div data-content-search-unit-key="turn-1:2:assistant" data-chatgpt-search-message-ids="a-new">
            <div data-markdown-text-style="assistant-message"><h2>Answer</h2><p>తెలుగు answer — 42</p></div>
          </div>
        </div>
      </main>
    `, 'text/html');
    const conversation = await new ChatGPTAdapter().extract(doc, 'https://chatgpt.com/c/current-layout');
    expect(conversation.messages.map((message) => message.rawText)).toEqual([
      'தமிழ் prompt नमस्ते',
      'Answerతెలుగు answer — 42',
    ]);
    const exported = await runExport({ conversation, format: 'pdf', settings: DEFAULT_SETTINGS, selectionMode: 'all' });
    const bytes = exported.data as Uint8Array;
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    await mkdir('artifacts/pdf-samples', { recursive: true });
    await writeFile('artifacts/pdf-samples/chatgpt-current-layout.pdf', bytes);
  });

  it('exports Markdown with assets ZIP when markdownImageMode is assets', async () => {
    const result = await runExport({
      conversation: sampleConv,
      format: 'markdown',
      settings: { ...DEFAULT_SETTINGS, markdownImageMode: 'assets' },
      selectionMode: 'all',
    });
    expect(result.mimeType).toBe('application/zip');
    expect(result.filename.endsWith('.zip')).toBe(true);
    const bytes = result.data as Uint8Array;
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });

  it('exports all three PDF themes', async () => {
    for (const theme of ['academic', 'minimal', 'original'] as const) {
      const result = await runExport({
        conversation: sampleConv,
        format: 'pdf',
        settings: { ...DEFAULT_SETTINGS, defaultPdfTheme: theme },
        selectionMode: 'all',
      });
      const bytes = result.data as Uint8Array;
      expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    }
  });

  it('embeds Unicode fonts and preserves accented, Hindi, Telugu, currency, math, and punctuation text', async () => {
    const multilingual = createUniversalConversation({
      title: 'Unicode: café — € ₹ ∑',
      platform: 'chatgpt',
      platformName: 'ChatGPT',
      sourceUrl: 'https://chatgpt.com/c/unicode',
      messages: [{
        id: 'unicode-1', role: 'assistant', sequence: 1,
        rawText: 'Café déjà vu — “quotes” € ₹ ∑. नमस्ते दुनिया। తెలుగు భాషలో నమస్కారం.',
        citations: [], attachments: [],
        blocks: [
          { type: 'heading', level: 1, text: 'Mixed language PDF sample' },
          { type: 'paragraph', text: 'Café déjà vu — “quotes” € ₹ ∑. नमस्ते दुनिया। తెలుగు భాషలో నమస్కారం.' },
          { type: 'paragraph', text: 'Inline emphasis and code', runs: [{ text: 'Inline ' }, { text: 'bold', bold: true }, { text: ' and ' }, { text: 'italic', italic: true }, { text: ' and ' }, { text: 'code', code: true }] },
          { type: 'table', caption: 'Sample table', headers: ['Language', 'Text'], rows: [['Hindi', 'नमस्ते दुनिया।'], ['Telugu', 'తెలుగు భాషలో నమస్కారం.']] },
          { type: 'unordered_list', items: [{ type: 'list_item', text: 'Unicode list entry ✓' }] },
          { type: 'code', language: 'text', code: 'const greeting = "నమస్కారం";\n  console.log(greeting);' },
          { type: 'image', id: 'sample-image', src: TINY_PNG, dataUrl: TINY_PNG, alt: 'Embedded test image', status: 'embedded', metadata: { sourceType: 'generated', mimeType: 'image/png', width: 1, height: 1 } },
        ],
      }],
    });
    const result = await runExport({ conversation: multilingual, format: 'pdf', settings: DEFAULT_SETTINGS, selectionMode: 'all' });
    const bytes = result.data as Uint8Array;
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const { PDFDocument } = await import('pdf-lib');
    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBeGreaterThan(0);
    expect(bytes.byteLength).toBeGreaterThan(20_000);
    await mkdir('artifacts/pdf-samples', { recursive: true });
    await writeFile('artifacts/pdf-samples/ai-to-pdf-unicode-sample.pdf', bytes);
  });

  it('renders enclosed Latin symbols such as U+24C8 with the Symbols fallback font', async () => {
    const enclosedSymbol = createUniversalConversation({
      title: 'Symbol coverage',
      platform: 'chatgpt',
      platformName: 'ChatGPT',
      sourceUrl: 'https://chatgpt.com/c/symbol-coverage',
      messages: [{
        id: 'symbol-coverage', role: 'assistant', sequence: 1,
        rawText: 'Circled symbol: Ⓢ', citations: [], attachments: [],
        blocks: [{ type: 'paragraph', text: 'Circled symbol: Ⓢ' }],
      }],
    });
    const result = await runExport({ conversation: enclosedSymbol, format: 'pdf', settings: DEFAULT_SETTINGS, selectionMode: 'all' });
    const bytes = result.data as Uint8Array;
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
  });

  it('creates a valid multi-page PDF without truncating a 30-page document', async () => {
    const paragraph = 'Long document regression content: The quick brown fox crosses page boundaries without clipping. '.repeat(4);
    const long = createUniversalConversation({
      title: 'Thirty Page Regression', platform: 'chatgpt', platformName: 'ChatGPT', sourceUrl: 'https://chatgpt.com/c/long',
      messages: [{
        id: 'long-1', role: 'assistant', sequence: 1, rawText: paragraph.repeat(500), citations: [], attachments: [],
        blocks: Array.from({ length: 500 }, () => ({ type: 'paragraph' as const, text: paragraph })),
      }],
    });
    const result = await runExport({ conversation: long, format: 'pdf', settings: DEFAULT_SETTINGS, selectionMode: 'all' });
    const bytes = result.data as Uint8Array;
    const { PDFDocument } = await import('pdf-lib');
    const parsed = await PDFDocument.load(bytes);
    expect(parsed.getPageCount()).toBeGreaterThanOrEqual(30);
    expect(bytes.byteLength).toBeGreaterThan(30_000);
  }, 30_000);

  it('keeps exporting when a glyph is missing and reports its visible code-point marker', async () => {
    const unsupported = createUniversalConversation({
      title: 'Missing glyph regression', platform: 'chatgpt', platformName: 'ChatGPT', sourceUrl: 'https://chatgpt.com/c/glyph',
      messages: [{ id: 'missing-glyph', role: 'assistant', sequence: 1, rawText: 'Private glyph: \uE000; emoji: 🫠', citations: [], attachments: [], blocks: [{ type: 'paragraph', text: 'Private glyph: \uE000; emoji: 🫠' }] }],
    });
    const result = await runExport({ conversation: unsupported, format: 'pdf', settings: DEFAULT_SETTINGS, selectionMode: 'all' });
    const bytes = result.data as Uint8Array;
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining('U+E000'),
      expect.stringContaining('U+1FAE0'),
    ]));
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(0);
  });

  it('uses landscape page dimensions automatically for wide tables', async () => {
    const wide = createUniversalConversation({
      title: 'Wide table', platform: 'chatgpt', platformName: 'ChatGPT', sourceUrl: 'https://chatgpt.com/c/table',
      messages: [{ id: 'wide-table', role: 'assistant', sequence: 1, rawText: 'Wide table content', citations: [], attachments: [], blocks: [{ type: 'table', headers: ['A', 'B', 'C', 'D'], rows: [['1', '2', '3', '4']] }] }],
    });
    const result = await runExport({ conversation: wide, format: 'pdf', settings: DEFAULT_SETTINGS, selectionMode: 'all' });
    const { PDFDocument } = await import('pdf-lib');
    const page = (await PDFDocument.load(result.data as Uint8Array)).getPage(0);
    expect(page.getWidth()).toBeGreaterThan(page.getHeight());
  });

  it('adds a contents page with references when enabled', async () => {
    const contents = createUniversalConversation({
      title: 'Contents test', platform: 'chatgpt', platformName: 'ChatGPT', sourceUrl: 'https://chatgpt.com/c/toc',
      messages: [{ id: 'toc', role: 'assistant', sequence: 1, rawText: 'Section content', citations: [], attachments: [], blocks: [{ type: 'heading', level: 1, text: 'Section One' }, { type: 'paragraph', text: 'Section content' }] }],
    });
    const result = await runExport({ conversation: contents, format: 'pdf', settings: { ...DEFAULT_SETTINGS, includeTableOfContents: true }, selectionMode: 'all' });
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(result.data as Uint8Array)).getPageCount()).toBeGreaterThanOrEqual(2);
  });
});
