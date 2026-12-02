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

  it('extracts ordered messages from the current ChatGPT transcript list and preserves rich blocks', async () => {
    const doc = parseHtml(`
      <html><head><title>Rich notes - ChatGPT</title></head><body><main>
        <section aria-label="Conversation" data-web-mobile-conversation>
          <ol aria-label="Conversation" data-conversation-transcript>
            <li data-testid="conversation-turn-1"><div data-message-author-role="user" data-message-id="u1"><div data-message-content><p>Explain <strong>quadratic</strong> growth. తెలుగు</p></div></div></li>
            <li data-testid="conversation-turn-2"><div data-message-author-role="assistant" data-message-id="a1"><div data-message-content class="markdown">
              <h2>Growth</h2><p>For <code>n</code>, use:</p><pre><code class="language-python">print(n ** 2)</code></pre>
              <ol><li>First</li><li>Second</li></ol><table><thead><tr><th>n</th><th>n²</th></tr></thead><tbody><tr><td>2</td><td>4</td></tr></tbody></table>
              <p><span class="katex"><annotation encoding="application/x-tex">n^2</annotation></span></p>
              <div class="katex-display"><span class="katex"><annotation encoding="application/x-tex">x^2 + y^2</annotation></span></div>
              <blockquote><p>Quoted explanation</p></blockquote><p><a href="https://example.com/math">Reference</a></p>
              <img src="https://example.com/plot.png" alt="Generated plot" width="320" height="180">
            </div></div></li>
            <li data-testid="conversation-turn-3"><div data-message-author-role="user" data-message-id="u2"><div data-message-content>What about 3?</div></div></li>
            <li data-testid="conversation-turn-4"><div data-message-author-role="assistant" data-message-id="a2"><div data-message-content><p>9</p></div></div></li>
            <li aria-hidden="true" data-testid="conversation-turn-4"><div data-message-author-role="assistant" data-message-id="a2"><div data-message-content>duplicate hidden rendering</div></div></li>
          </ol>
        </section>
      </main></body></html>
    `);
    const adapter = getAdapterForDocument(doc, 'https://chatgpt.com/c/rich')!;
    const conv = await adapter.extract(doc, 'https://chatgpt.com/c/rich');
    expect(conv.messages.map((m) => [m.id, m.role, m.sequence])).toEqual([
      ['u1', 'user', 1], ['a1', 'assistant', 2], ['u2', 'user', 3], ['a2', 'assistant', 4],
    ]);
    expect(conv.messages[1].blocks.some((b) => b.type === 'heading')).toBe(true);
    expect(conv.messages[1].blocks.some((b) => b.type === 'code')).toBe(true);
    expect(conv.messages[1].blocks.some((b) => b.type === 'ordered_list')).toBe(true);
    expect(conv.messages[1].blocks.some((b) => b.type === 'table')).toBe(true);
    expect(conv.messages[1].blocks.some((b) => b.type === 'math' && b.latex === 'x^2 + y^2')).toBe(true);
    expect(conv.messages[1].blocks.some((b) => b.type === 'quote')).toBe(true);
    expect(conv.messages[1].blocks.some((b) => b.type === 'image' && b.alt === 'Generated plot')).toBe(true);
    expect(conv.messages[0].rawText).toContain('తెలుగు');
    expect(conv.extractionDiagnostics).toMatchObject({
      pageDetected: true, conversationDetected: true, messageContainerFound: true,
      userMessagesFound: 2, assistantMessagesFound: 2, totalUniqueMessages: 4,
    });
  });

  it('extracts the observed transcript generation with data-message-role on list items', async () => {
    const doc = parseHtml(`
      <main>
        <ol aria-label="Conversation" data-conversation-transcript>
          <li id="prompt-1" data-message-role="user">
            <h4 data-message-attribution>You said:</h4>
            <button data-user-message-bubble="true"><p data-user-message-copy>Keep this prompt.</p></button>
          </li>
          <li id="answer-1" data-message-role="assistant" data-message-complete>
            <h4 data-message-attribution>ChatGPT said:</h4>
            <div data-assistant-markdown><p>Keep <strong>this answer</strong>.</p><pre><code>const ok = true;</code></pre></div>
          </li>
        </ol>
        <nav><a>Ignore sidebar prompt</a></nav>
      </main>
    `);
    const adapter = getAdapterForDocument(doc, 'https://chatgpt.com/c/role-attribute')!;
    const conversation = await adapter.extract(doc, 'https://chatgpt.com/c/role-attribute');
    expect(conversation.messages.map(({ id, role, rawText }) => [id, role, rawText])).toEqual([
      ['prompt-1', 'user', 'Keep this prompt.'],
      ['answer-1', 'assistant', 'Keep this answer.const ok = true;'],
    ]);
    expect(conversation.messages[1].blocks.some((block) => block.type === 'code')).toBe(true);
  });

  it('extracts role-suffixed ChatGPT search units without assigning turn parity', async () => {
    const doc = parseHtml(`
      <main data-chatgpt-conversation-selection-target="true" data-thread-find-target="conversation" data-app-action-timeline-scroll>
        <div data-turn-key="turn-1">
          <div data-content-search-unit-key="fallback-turn-1:0:user" data-chatgpt-search-message-ids="user-1">
            <button data-user-message-bubble="true"><div dir="auto"><p>Question one</p></div></button>
          </div>
          <div data-content-search-unit-key="fallback-turn-1:2:assistant" data-chatgpt-search-message-ids="assistant-1">
            <h4 data-conversation-role="assistant">ChatGPT said:</h4>
            <div data-markdown-text-style="assistant-message"><p>Answer one</p></div>
          </div>
        </div>
        <div data-turn-key="turn-2">
          <div data-chatgpt-search-unit-key="fallback-turn-2:2:assistant" data-chatgpt-search-message-ids="assistant-2">
            <div data-markdown-text-style="assistant-message"><p>Follow-up assistant content</p></div>
          </div>
        </div>
      </main>
    `);
    const conversation = await getAdapterForDocument(doc, 'https://chatgpt.com/c/new-layout')!
      .extract(doc, 'https://chatgpt.com/c/new-layout');
    expect(conversation.messages.map(({ id, role, rawText }) => [id, role, rawText])).toEqual([
      ['user-1', 'user', 'Question one'],
      ['assistant-1', 'assistant', 'Answer one'],
      ['assistant-2', 'assistant', 'Follow-up assistant content'],
    ]);
    expect(conversation.isComplete).toBe(false);
    expect(conversation.warnings.some((warning) => warning.code === 'VIRTUALIZED_LIST')).toBe(true);
  });

  it('distinguishes an empty new-chat page from a loaded conversation with unidentified turns', async () => {
    const emptyHome = parseHtml('<section aria-label="Conversation"><ol data-conversation-transcript></ol></section>');
    const homeAdapter = getAdapterForDocument(emptyHome, 'https://chatgpt.com/')!;
    await expect(homeAdapter.extract(emptyHome, 'https://chatgpt.com/')).rejects.toThrow(/home or new-chat page/i);

    const unrecognized = parseHtml('<ol data-conversation-transcript><li data-testid="conversation-turn-1"><div>Some rendered text</div></li></ol>');
    const conversationAdapter = getAdapterForDocument(unrecognized, 'https://chatgpt.com/c/loaded')! as import('../../src/adapters/chatgpt').ChatGPTAdapter;
    await expect(conversationAdapter.extract(unrecognized, 'https://chatgpt.com/c/loaded')).rejects.toThrow(/speaker roles were found/i);
    expect(conversationAdapter.getDiagnostics()).toMatchObject({
      conversationDetected: true,
      messageContainerFound: true,
      candidateTurnCount: 1,
      unknownRoleCandidateCount: 1,
      totalUniqueMessages: 0,
    });
  });

  it('waits for dynamically inserted messages and a streaming assistant turn to finish', async () => {
    const doc = parseHtml('<ol data-conversation-transcript><li data-testid="conversation-turn-1"><div data-message-author-role="user">Q</div></li><li data-is-streaming="true"><div data-message-author-role="assistant">A</div></li></ol>');
    const adapter = getAdapterForDocument(doc, 'https://chatgpt.com/c/streaming')!;
    const extraction = adapter.extract(doc, 'https://chatgpt.com/c/streaming');
    setTimeout(() => {
      doc.querySelector('[data-is-streaming]')?.removeAttribute('data-is-streaming');
      const li = doc.createElement('li');
      li.innerHTML = '<div data-message-author-role="assistant" data-message-id="followup">Follow-up</div>';
      doc.querySelector('[data-conversation-transcript]')?.append(li);
    }, 300);
    const result = await extraction;
    expect(result.messages.map((m) => m.rawText)).toEqual(['Q', 'A', 'Follow-up']);
  });

  it('does not treat a completed assistant turn without an optional completion marker as still streaming', async () => {
    const doc = parseHtml(`
      <ol data-conversation-transcript>
        <li data-message-role="user" id="q1"><p data-user-message-copy>Question</p></li>
        <li data-message-role="assistant" id="a1"><div data-assistant-markdown><p>Finished answer</p></div></li>
      </ol>
      <button hidden data-testid="stop-button" aria-label="Stop generating">Stop</button>
    `);
    const conversation = await getAdapterForDocument(doc, 'https://chatgpt.com/c/completed')!
      .extract(doc, 'https://chatgpt.com/c/completed');
    expect(conversation.messages.map((message) => message.rawText)).toEqual(['Question', 'Finished answer']);
  }, 10_000);

  it('preserves identical repeated ChatGPT messages when their source IDs differ', async () => {
    const doc = parseHtml('<ol data-conversation-transcript><li><div data-message-author-role="user" data-message-id="u1">Repeat</div></li><li><div data-message-author-role="user" data-message-id="u2">Repeat</div></li></ol>');
    const adapter = getAdapterForDocument(doc, 'https://chatgpt.com/c/repeat')!;
    const result = await adapter.extract(doc, 'https://chatgpt.com/c/repeat');
    expect(result.messages.map((m) => m.rawText)).toEqual(['Repeat', 'Repeat']);
  });

  it('extracts a long transcript in DOM order without loss or duplication', async () => {
    const turns = Array.from({ length: 120 }, (_, i) => {
      const role = i % 2 === 0 ? 'user' : 'assistant';
      return `<li data-testid="conversation-turn-${i + 1}"><div data-message-author-role="${role}" data-message-id="m${i + 1}"><p>Turn ${i + 1}</p></div></li>`;
    }).join('');
    const doc = parseHtml(`<ol data-conversation-transcript>${turns}</ol>`);
    const result = await getAdapterForDocument(doc, 'https://chatgpt.com/c/long')!.extract(doc, 'https://chatgpt.com/c/long');
    expect(result.messages).toHaveLength(120);
    expect(result.messages[0].rawText).toBe('Turn 1');
    expect(result.messages[119].rawText).toBe('Turn 120');
    expect(result.messages.every((message, i) => message.sequence === i + 1)).toBe(true);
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
