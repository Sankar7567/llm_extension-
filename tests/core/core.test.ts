import { describe, expect, it } from 'vitest';
import { applySelectionToConversation, createUniversalConversation } from '../../src/core/conversation-model';
import { normalizeElementToBlocks } from '../../src/core/normalizer';
import { preventPathTraversal, sanitizeHtml, sanitizeSvg, sanitizeUrl } from '../../src/core/sanitization';
import { formatFilenameFromTemplate, sanitizeFilename } from '../../src/shared/utilities';

describe('Core utilities and sanitization', () => {
  it('sanitizes filenames and formats template', () => {
    expect(sanitizeFilename('My: Chat / Test? *2026*')).toBe('My_Chat_Test_2026');
    const name = formatFilenameFromTemplate(
      '{platform}_{title}_{date}',
      {
        platformName: 'ChatGPT',
        title: 'Machine Learning: Notes?',
        extractedAt: '2026-11-28T10:00:00.000Z',
      },
      'pdf'
    );
    expect(name).toMatch(/^ChatGPT_Machine_Learning_Notes_2026-11-\d{2}\.pdf$/);
  });

  it('sanitizes URLs and blocks javascript/data-html', () => {
    expect(sanitizeUrl('https://example.com/path?a=1')).toBe('https://example.com/path?a=1');
    expect(sanitizeUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeUrl('data:image/png;base64,iVBORw0KGgo=')).toContain('data:image/png');
  });

  it('sanitizes HTML and SVG against XSS', () => {
    const clean = sanitizeHtml('<p>Hello</p><script>evil()</script><img src="x" onerror="alert(1)">');
    expect(clean).toContain('<p>Hello</p>');
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onerror');

    const cleanSvg = sanitizeSvg('<svg><script>alert(1)</script><rect width="10" height="10" onclick="x()"/></svg>');
    expect(cleanSvg).toContain('<rect');
    expect(cleanSvg).not.toContain('<script');
    expect(cleanSvg).not.toContain('onclick');
  });

  it('prevents path traversal', () => {
    expect(preventPathTraversal('../../etc/passwd')).not.toContain('..');
    expect(preventPathTraversal('a/b\\c')).toBe('a_b_c');
  });
});

describe('Conversation model & selection', () => {
  const conv = createUniversalConversation({
    title: 'Test Conv',
    platform: 'chatgpt',
    platformName: 'ChatGPT',
    sourceUrl: 'https://chatgpt.com/c/123',
    messages: [
      { id: 'm1', role: 'user', sequence: 1, blocks: [{ type: 'paragraph', text: 'Q1' }], citations: [], attachments: [], rawText: 'Q1' },
      { id: 'm2', role: 'assistant', sequence: 2, blocks: [{ type: 'paragraph', text: 'A1' }], citations: [], attachments: [], rawText: 'A1' },
      { id: 'm3', role: 'user', sequence: 3, blocks: [{ type: 'paragraph', text: 'Q2' }], citations: [], attachments: [], rawText: 'Q2' },
      { id: 'm4', role: 'assistant', sequence: 4, blocks: [{ type: 'paragraph', text: 'A2' }], citations: [], attachments: [], rawText: 'A2' },
    ],
  });

  it('deduplicates identical adjacent/repeated messages', () => {
    const withDup = createUniversalConversation({
      title: 'Dup',
      platform: 'chatgpt',
      platformName: 'ChatGPT',
      sourceUrl: 'https://chatgpt.com/c/1',
      messages: [
        ...conv.messages,
        { id: 'm1', role: 'user', sequence: 5, blocks: [{ type: 'paragraph', text: 'Q1' }], citations: [], attachments: [], rawText: 'Q1' },
      ],
    });
    expect(withDup.messages.length).toBe(4);
    expect(withDup.warnings.some((w) => w.code === 'DUPLICATE_DETECTED')).toBe(true);
  });

  it('applies selection modes: selected, from_message, range', () => {
    expect(applySelectionToConversation(conv, { mode: 'selected', selectedMessageIds: ['m2', 'm4'] }).messages.map((m) => m.id)).toEqual(['m2', 'm4']);
    expect(applySelectionToConversation(conv, { mode: 'from_message', fromMessageId: 'm3' }).messages.map((m) => m.id)).toEqual(['m3', 'm4']);
    expect(applySelectionToConversation(conv, { mode: 'range', rangeStart: 2, rangeEnd: 3 }).messages.map((m) => m.id)).toEqual(['m2', 'm3']);
  });

  it('preserves repeated text when it belongs to a distinct message ID', () => {
    const repeated = createUniversalConversation({
      title: 'Repeated', platform: 'chatgpt', platformName: 'ChatGPT', sourceUrl: 'https://chatgpt.com/c/1',
      messages: [
        { id: 'repeat-1', role: 'user', sequence: 1, blocks: [{ type: 'paragraph', text: 'Again' }], citations: [], attachments: [], rawText: 'Again' },
        { id: 'repeat-2', role: 'user', sequence: 2, blocks: [{ type: 'paragraph', text: 'Again' }], citations: [], attachments: [], rawText: 'Again' },
      ],
    });
    expect(repeated.messages).toHaveLength(2);
  });
});

describe('DOM Normalizer', () => {
  it('extracts headings, paragraphs, code, tables, lists, and lazy images', () => {
    document.body.innerHTML = `
      <div id="root">
        <h2>Overview</h2>
        <p>Hello <strong>world</strong> with <a href="https://example.com">link</a>.</p>
        <pre><code class="language-python">print("hi")</code></pre>
        <table><thead><tr><th>Col A</th><th>Col B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>
        <ul><li>First</li><li>Second</li></ul>
        <img data-src="https://example.com/pic.png" srcset="https://example.com/pic-1x.png 1x, https://example.com/pic-2x.png 2x" alt="Diagram" width="300" height="200" />
      </div>
    `;
    const root = document.getElementById('root')!;
    const blocks = normalizeElementToBlocks(root);
    expect(blocks.some((b) => b.type === 'heading' && b.level === 2)).toBe(true);
    expect(blocks.some((b) => b.type === 'paragraph' && b.runs?.some((r) => r.bold && r.text === 'world'))).toBe(true);
    expect(blocks.some((b) => b.type === 'code' && b.language === 'python')).toBe(true);
    expect(blocks.some((b) => b.type === 'table' && b.headers[0] === 'Col A')).toBe(true);
    expect(blocks.some((b) => b.type === 'unordered_list' && b.items.length === 2)).toBe(true);
    const img = blocks.find((b) => b.type === 'image');
    expect(img).toBeDefined();
    if (img?.type === 'image') {
      expect(img.src).toBe('https://example.com/pic-2x.png');
    }
  });
});
