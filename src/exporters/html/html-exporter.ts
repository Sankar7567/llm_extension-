import type {
  CodeBlock,
  ContentBlock,
  ExportResult,
  ExportSettings,
  ImageBlock,
  MathBlock,
  OrderedListBlock,
  QuoteBlock,
  TableBlock,
  UniversalConversation,
  UnorderedListBlock,
} from '../../shared/types';
import type { Exporter } from '../base-exporter';
import { escapeHtml } from '../../shared/utilities';

function blockToHtml(block: ContentBlock): string {
  switch (block.type) {
    case 'heading': {
      const h = block as { level: number; text: string };
      return `<h${h.level}>${escapeHtml(h.text)}</h${h.level}>`;
    }
    case 'paragraph': {
      if (!block.runs || block.runs.length === 0) return `<p>${escapeHtml(block.text)}</p>`;
      return `<p>${runsToHtml(block.runs)}</p>`;
    }
    case 'code': {
      const cb = block as CodeBlock;
      const lang = cb.language ? ` class="language-${escapeHtml(cb.language)}"` : '';
      return `<pre><code${lang}>${escapeHtml(cb.code)}</code></pre>`;
    }
    case 'math': {
      const mb = block as MathBlock;
      if (mb.displayMode) {
        return `<div class="math math-display">$$${escapeHtml(mb.latex)}$$</div>`;
      }
      return `<span class="math math-inline">$${escapeHtml(mb.latex)}$</span>`;
    }
    case 'table': {
      const tb = block as TableBlock;
      const header = tb.headers.length > 0
        ? `<thead><tr>${tb.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>`
        : '';
      const body = `<tbody>${tb.rows.map((r) =>
        `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`
      ).join('')}</tbody>`;
      const caption = tb.caption ? `<caption>${escapeHtml(tb.caption)}</caption>` : '';
      return `<div class="table-wrapper"><table>${caption}${header}${body}</table></div>`;
    }
    case 'image': {
      const ib = block as ImageBlock;
      const src = ib.dataUrl || escapeHtml(ib.src);
      const alt = escapeHtml(ib.alt || '');
      if (ib.status === 'failed' || ib.status === 'metadata_only') {
        return `<figure class="image-failed"><p>⚠ Image unavailable: ${alt || escapeHtml(ib.src.slice(0, 80))}</p></figure>`;
      }
      return `<figure><img src="${src}" alt="${alt}" loading="lazy" />${alt ? `<figcaption>${alt}</figcaption>` : ''}</figure>`;
    }
    case 'ordered_list': {
      const ol = block as OrderedListBlock;
      const start = ol.start !== undefined && ol.start !== 1 ? ` start="${ol.start}"` : '';
      return `<ol${start}>${ol.items.map((item) =>
        `<li>${escapeHtml(item.text)}${item.children ? item.children.map(blockToHtml).join('') : ''}</li>`
      ).join('')}</ol>`;
    }
    case 'unordered_list': {
      const ul = block as UnorderedListBlock;
      return `<ul>${ul.items.map((item) =>
        `<li>${runsToHtml(item.runs) || escapeHtml(item.text)}${item.children ? item.children.map(blockToHtml).join('') : ''}</li>`
      ).join('')}</ul>`;
    }
    case 'quote': {
      const qb = block as QuoteBlock;
      const inner = qb.children ? qb.children.map(blockToHtml).join('') : `<p>${escapeHtml(qb.text)}</p>`;
      return `<blockquote>${inner}</blockquote>`;
    }
    case 'horizontal_rule':
      return '<hr />';
    case 'link':
      return `<a href="${escapeHtml(block.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(block.text)}</a>`;
    case 'attachment':
      return `<div class="attachment">📎 ${escapeHtml(block.name)}</div>`;
    default:
      return '';
  }
}

function runsToHtml(runs: { text: string; bold?: boolean; italic?: boolean; code?: boolean; strikethrough?: boolean; href?: string }[] | undefined): string {
  if (!runs || runs.length === 0) return '';
  return runs.map((r) => {
    let t = escapeHtml(r.text);
    if (r.code) t = `<code>${t}</code>`;
    if (r.bold) t = `<strong>${t}</strong>`;
    if (r.italic) t = `<em>${t}</em>`;
    if (r.strikethrough) t = `<del>${t}</del>`;
    if (r.href) t = `<a href="${escapeHtml(r.href)}" target="_blank" rel="noopener noreferrer">${t}</a>`;
    return t;
  }).join('');
}

function getHtmlTemplate(
  title: string,
  body: string,
  darkMode: boolean,
  platform: string,
  exportedAt: string,
  sourceUrl: string
): string {
  return `<!DOCTYPE html>
<html lang="en" data-theme="${darkMode ? 'dark' : 'light'}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
<meta name="generator" content="Universal AI Chat Exporter" />
<meta name="description" content="${escapeHtml(title)} - exported from ${escapeHtml(platform)}" />
<style>
:root { --bg:#fff;--surface:#f9f9f9;--border:#e0e0e0;--text:#1a1a1a;--muted:#666;--user-bg:#EBF5FF;--user-border:#3B82F6;--ai-bg:#F0FDF4;--ai-border:#22c55e;--code-bg:#1e1e1e;--code-text:#d4d4d4;--link:#2563eb; }
[data-theme=dark] { --bg:#0f0f0f;--surface:#1a1a1a;--border:#333;--text:#e8e8e8;--muted:#999;--user-bg:#1e2d42;--user-border:#3B82F6;--ai-bg:#152318;--ai-border:#22c55e;--code-bg:#111;--code-text:#ccc;--link:#60a5fa; }
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:var(--bg);color:var(--text);line-height:1.65;padding:2rem 1rem;max-width:900px;margin:0 auto}
header{margin-bottom:2rem;padding-bottom:1rem;border-bottom:2px solid var(--border)}
header h1{font-size:1.5rem;margin-bottom:.5rem}
header .meta{font-size:.85rem;color:var(--muted)}
.message{border-radius:8px;padding:1.25rem 1.5rem;margin:1.25rem 0;border-left:4px solid var(--border)}
.message.user{background:var(--user-bg);border-color:var(--user-border)}
.message.assistant{background:var(--ai-bg);border-color:var(--ai-border)}
.message-header{font-size:.8rem;font-weight:600;margin-bottom:.75rem;color:var(--muted);text-transform:uppercase;letter-spacing:.05em}
.message-header .role-label{font-size:.9rem;color:var(--text)}
.message p{margin:.5em 0}
.message h1,.message h2,.message h3,.message h4{margin:1em 0 .5em}
.message ul,.message ol{padding-left:1.5rem;margin:.5em 0}
.message li{margin:.25em 0}
.message blockquote{border-left:3px solid var(--border);padding:.5rem 1rem;margin:.5em 0;color:var(--muted)}
.message pre{background:var(--code-bg);color:var(--code-text);padding:1rem;border-radius:6px;overflow-x:auto;margin:.75em 0;font-family:'Fira Code','Cascadia Code','Consolas',monospace;font-size:.88rem;line-height:1.5}
.message code{background:var(--code-bg);color:var(--code-text);padding:.15em .3em;border-radius:3px;font-size:.9em;font-family:'Fira Code','Cascadia Code','Consolas',monospace}
.message pre code{background:transparent;padding:0}
.message table{border-collapse:collapse;width:100%;margin:.75em 0;overflow-x:auto;display:block}
.message th,.message td{border:1px solid var(--border);padding:.5em .75em;text-align:left}
.message th{background:var(--surface);font-weight:600}
.table-wrapper{overflow-x:auto;margin:.75em 0}
.message figure{margin:.75em 0;text-align:center}
.message img{max-width:100%;border-radius:4px;height:auto}
.message figcaption{font-size:.8rem;color:var(--muted);margin-top:.3em}
.image-failed{background:var(--surface);border:1px dashed var(--border);border-radius:4px;padding:.75rem;color:var(--muted);font-style:italic}
.citations{margin-top:1rem;font-size:.85rem;color:var(--muted)}
.citations h4{margin-bottom:.5rem}
.citations a{color:var(--link)}
.attachment{background:var(--surface);border:1px solid var(--border);border-radius:4px;padding:.4rem .75rem;display:inline-block;margin:.25rem 0;font-size:.85rem}
.warnings{background:#fff3cd;border:1px solid #ffc107;border-radius:6px;padding:1rem;margin:2rem 0;font-size:.88rem}
[data-theme=dark] .warnings{background:#332900;border-color:#9a7000}
.warnings h3{margin-bottom:.5rem}
.warnings ul{padding-left:1.25rem}
.math{font-style:italic;padding:.2em .4em;background:var(--surface);border-radius:3px}
.math-display{text-align:center;padding:.75em;margin:.5em 0}
a{color:var(--link)}
hr{border:none;border-top:1px solid var(--border);margin:1.5em 0}
footer{margin-top:3rem;padding-top:1rem;border-top:1px solid var(--border);font-size:.8rem;color:var(--muted)}
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(title)}</h1>
  <div class="meta">
    <strong>Platform:</strong> ${escapeHtml(platform)} &nbsp;|&nbsp;
    <strong>Exported:</strong> ${escapeHtml(exportedAt)} &nbsp;|&nbsp;
    <strong>Source:</strong> <a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceUrl)}</a>
  </div>
</header>
${body}
<footer>Generated by <strong>Universal AI Chat Exporter</strong> — All processing performed locally.</footer>
</body>
</html>`;
}

export class HtmlExporter implements Exporter {
  format = 'html';

  async export(
    conversation: UniversalConversation,
    settings: ExportSettings,
    customTitle?: string
  ): Promise<ExportResult> {
    const title = customTitle?.trim() || conversation.title;
    const warnings: string[] = [];
    const bodyParts: string[] = [];

    for (const msg of conversation.messages) {
      const isUser = msg.role === 'user';
      const roleClass = isUser ? 'user' : msg.role === 'assistant' ? 'assistant' : 'system';
      const roleLabel = isUser ? 'User' : msg.role === 'assistant' ? conversation.platformName : msg.role;
      const timeStr = msg.timestamp ? ` &mdash; ${escapeHtml(new Date(msg.timestamp).toLocaleString())}` : '';

      const contentHtml = msg.blocks.map(blockToHtml).join('\n');
      let citationsHtml = '';
      if (msg.citations.length > 0) {
        citationsHtml = `<div class="citations"><h4>Sources</h4><ol>${msg.citations.map(
          (c) => `<li><a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.title || c.url)}</a></li>`
        ).join('')}</ol></div>`;
      }

      bodyParts.push(`
<div class="message ${roleClass}">
  <div class="message-header"><span class="role-label">${escapeHtml(roleLabel)}</span>${timeStr}</div>
  <div class="message-body">
    ${contentHtml}
    ${citationsHtml}
  </div>
</div>`);
    }

    if (conversation.warnings.length > 0) {
      bodyParts.push(`<div class="warnings"><h3>⚠ Extraction Warnings</h3><ul>${
        conversation.warnings.map((w) => {
          warnings.push(w.message);
          return `<li>${escapeHtml(w.message)}</li>`;
        }).join('')
      }</ul></div>`);
    }

    const html = getHtmlTemplate(
      title,
      bodyParts.join('\n'),
      settings.htmlTheme === 'dark',
      conversation.platformName,
      new Date(conversation.extractedAt).toLocaleString(),
      conversation.sourceUrl
    );

    return {
      filename: '',
      mimeType: 'text/html;charset=utf-8',
      data: html,
      isBinary: false,
      warnings,
    };
  }
}
