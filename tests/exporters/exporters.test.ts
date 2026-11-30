import { describe, expect, it } from 'vitest';
import { createUniversalConversation } from '../../src/core/conversation-model';
import { runExport } from '../../src/exporters';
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
});
