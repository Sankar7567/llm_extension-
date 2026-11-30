import { describe, expect, it } from 'vitest';
import { getAdapterForDocument } from '../../src/adapters/registry';

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('Platform Adapters', () => {
  it('extracts ChatGPT conversation', async () => {
    const doc = parseHtml(`
      <html><head><title>ML Notes - ChatGPT</title></head><body>
        <main>
          <div data-message-author-role="user"><div class="whitespace-pre-wrap">Explain gradient descent.</div></div>
          <div data-message-author-role="assistant"><div class="markdown"><p>Gradient descent minimizes loss.</p><pre><code class="language-python">w -= lr * grad</code></pre></div></div>
        </main>
      </body></html>
    `);
    const adapter = getAdapterForDocument(doc, 'https://chatgpt.com/c/abc')!;
    expect(adapter.id).toBe('chatgpt');
    const conv = await adapter.extract(doc, 'https://chatgpt.com/c/abc');
    expect(conv.messages).toHaveLength(2);
    expect(conv.messages[0].role).toBe('user');
    expect(conv.messages[1].role).toBe('assistant');
    expect(conv.stats.codeBlockCount).toBe(1);
  });

  it('extracts Claude conversation', async () => {
    const doc = parseHtml(`
      <html><head><title>Claude</title></head><body>
        <main>
          <div data-testid="user-message"><p>Hi Claude</p></div>
          <div data-testid="assistant-message"><div class="prose"><p>Hello! Here is a table:</p><table><tr><th>K</th><th>V</th></tr><tr><td>a</td><td>1</td></tr></table></div></div>
        </main>
      </body></html>
    `);
    const adapter = getAdapterForDocument(doc, 'https://claude.ai/chat/123')!;
    expect(adapter.id).toBe('claude');
    const conv = await adapter.extract(doc, 'https://claude.ai/chat/123');
    expect(conv.messages).toHaveLength(2);
    expect(conv.stats.tableCount).toBe(1);
  });

  it('extracts Gemini conversation', async () => {
    const doc = parseHtml(`
      <html><head><title>Gemini</title></head><body>
        <user-query><p class="query-text">What is 2+2?</p></user-query>
        <model-response><message-content><p>4</p></message-content></model-response>
      </body></html>
    `);
    const adapter = getAdapterForDocument(doc, 'https://gemini.google.com/app/xyz')!;
    expect(adapter.id).toBe('gemini');
    const conv = await adapter.extract(doc, 'https://gemini.google.com/app/xyz');
    expect(conv.messages).toHaveLength(2);
    expect(conv.messages[0].role).toBe('user');
    expect(conv.messages[1].role).toBe('assistant');
  });

  it('extracts Copilot, Perplexity, DeepSeek, Grok, Mistral, and Generic fallback', async () => {
    const cases = [
      {
        id: 'copilot',
        url: 'https://copilot.microsoft.com/chats/1',
        html: '<div data-content="user-message"><p>U</p></div><div data-content="ai-message"><p>A</p></div>',
      },
      {
        id: 'perplexity',
        url: 'https://www.perplexity.ai/search/1',
        html: '<div class="UserMessage"><p>Query</p></div><div class="AnswerBody"><p>Answer</p><a data-citation="1" href="https://example.com">Src</a></div>',
      },
      {
        id: 'deepseek',
        url: 'https://chat.deepseek.com/a/chat/s/1',
        html: '<div data-role="user"><p>Prompt</p></div><div data-role="assistant"><div class="markdown"><p>Reply</p></div></div>',
      },
      {
        id: 'grok',
        url: 'https://grok.com/chat/1',
        html: '<div data-message-author-role="user"><p>Hey Grok</p></div><div data-message-author-role="assistant"><p>Hey human</p></div>',
      },
      {
        id: 'mistral',
        url: 'https://chat.mistral.ai/chat/1',
        html: '<div data-message-role="user"><p>Bonjour</p></div><div data-message-role="assistant"><p>Salut!</p></div>',
      },
      {
        id: 'generic',
        url: 'https://local-llm.example.org/chat',
        html: '<main><div role="article" class="user-msg"><p>Hi</p></div><div role="article" class="ai-msg"><p>Hello</p></div></main>',
      },
    ];

    for (const c of cases) {
      const doc = parseHtml(`<html><body>${c.html}</body></html>`);
      const adapter = getAdapterForDocument(doc, c.url)!;
      expect(adapter.id).toBe(c.id);
      const conv = await adapter.extract(doc, c.url);
      expect(conv.messages.length).toBe(2);
      if (c.id === 'generic') {
        expect(conv.warnings.some((w) => w.code === 'FALLBACK_ADAPTER')).toBe(true);
      }
    }
  });
});
