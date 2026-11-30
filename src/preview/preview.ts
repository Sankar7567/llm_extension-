import type { ContentBlock, ExportFormat, ExportSettings, PdfTheme, SelectionMode, UniversalConversation } from '../shared/types';
import { loadSettings } from '../shared/storage';
import { escapeHtml, getBrowserApi } from '../shared/utilities';

const api = getBrowserApi()!;

function el<T extends HTMLElement>(id: string): T { return document.getElementById(id) as T; }
function show(id: string) { el(id).classList.remove('hidden'); }
function hide(id: string) { el(id).classList.add('hidden'); }

let conversation: UniversalConversation | null = null;
let settings: ExportSettings;
const selectedMessageIds = new Set<string>();

function renderBlock(block: ContentBlock): string {
  switch (block.type) {
    case 'heading': return `<h${block.level}>${escapeHtml(block.text)}</h${block.level}>`;
    case 'paragraph': {
      if (block.runs) {
        const runsHtml = block.runs
          .map((r) => {
            let t = escapeHtml(r.text);
            if (r.code) t = `<code>${t}</code>`;
            if (r.bold) t = `<strong>${t}</strong>`;
            if (r.italic) t = `<em>${t}</em>`;
            if (r.strikethrough) t = `<del>${t}</del>`;
            if (r.href) t = `<a href="${escapeHtml(r.href)}" target="_blank" rel="noopener noreferrer">${t}</a>`;
            return t;
          }).join('');
        return `<p>${runsHtml}</p>`;
      }
      return `<p>${escapeHtml(block.text)}</p>`;
    }
    case 'code': {
      const lang = block.language ? ` class="language-${escapeHtml(block.language)}"` : '';
      return `<pre><code${lang}>${escapeHtml(block.code)}</code></pre>`;
    }
    case 'math': {
      return block.displayMode
        ? `<div class="math-display"><em>[Math: ${escapeHtml(block.latex)}]</em></div>`
        : `<span><em>${escapeHtml(block.latex)}</em></span>`;
    }
    case 'table': {
      const header = block.headers.length > 0
        ? `<thead><tr>${block.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>`
        : '';
      const body = `<tbody>${block.rows.map((r) =>
        `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`
      ).join('')}</tbody>`;
      return `<table>${header}${body}</table>`;
    }
    case 'image': {
      if (block.status === 'failed' || block.status === 'metadata_only') {
        return `<div class="image-failed">⚠ Image unavailable: ${escapeHtml(block.alt || block.src.slice(0, 60))}</div>`;
      }
      const src = block.dataUrl || escapeHtml(block.src);
      const alt = escapeHtml(block.alt || '');
      return `<figure><img src="${src}" alt="${alt}" loading="lazy" />${alt ? `<figcaption>${alt}</figcaption>` : ''}</figure>`;
    }
    case 'ordered_list': {
      return `<ol start="${block.start ?? 1}">${block.items.map((item) => `<li>${escapeHtml(item.text)}${item.children ? item.children.map(renderBlock).join('') : ''}</li>`).join('')}</ol>`;
    }
    case 'unordered_list': {
      return `<ul>${block.items.map((item) => `<li>${escapeHtml(item.text)}${item.children ? item.children.map(renderBlock).join('') : ''}</li>`).join('')}</ul>`;
    }
    case 'quote': {
      const inner = block.children ? block.children.map(renderBlock).join('') : `<p>${escapeHtml(block.text)}</p>`;
      return `<blockquote>${inner}</blockquote>`;
    }
    case 'horizontal_rule': return '<hr />';
    case 'link': return `<a href="${escapeHtml(block.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(block.text)}</a>`;
    case 'attachment': return `<div>📎 ${escapeHtml(block.name)}</div>`;
    default: return '';
  }
}

function renderConversation(conv: UniversalConversation) {
  const container = el('preview-content');
  container.innerHTML = '';

  // Metadata card
  const meta = document.createElement('div');
  meta.className = 'preview-meta';
  meta.innerHTML = `
    <h1>${escapeHtml(conv.title)}</h1>
    <div class="meta-tags">
      <span class="meta-tag">${escapeHtml(conv.platformName)}</span>
      <span class="meta-tag">${conv.messages.length} messages</span>
      <span class="meta-tag">${conv.stats.imageCount} images</span>
      <span class="meta-tag">${conv.stats.codeBlockCount} code blocks</span>
      <span class="meta-tag">${new Date(conv.extractedAt).toLocaleDateString()}</span>
    </div>`;
  container.appendChild(meta);

  // Update sidebar stats
  el('stat-msgs').textContent = String(conv.messages.length);
  el('stat-imgs').textContent = `${conv.stats.embeddedImageCount}/${conv.stats.imageCount}`;
  el('stat-code').textContent = String(conv.stats.codeBlockCount);
  el('stat-tables').textContent = String(conv.stats.tableCount);

  // Warnings
  if (conv.warnings.length > 0) {
    show('warnings-panel');
    const list = el('warnings-list');
    list.innerHTML = '';
    for (const w of conv.warnings) {
      const li = document.createElement('li');
      li.textContent = w.message;
      list.appendChild(li);
    }
  }

  // Message cards
  for (const msg of conv.messages) {
    const card = document.createElement('div');
    const isUser = msg.role === 'user';
    card.className = `message-card ${isUser ? 'user' : 'assistant'}`;
    card.dataset.msgId = msg.id;

    const timeStr = msg.timestamp
      ? `<span class="message-timestamp">${escapeHtml(new Date(msg.timestamp).toLocaleTimeString())}</span>`
      : '';
    const roleLabel = isUser ? 'User' : conv.platformName;

    card.innerHTML = `
      <div class="message-header">
        <span class="message-role">${escapeHtml(roleLabel)}</span>
        <span class="message-seq">#${msg.sequence}</span>
        ${timeStr}
        <input type="checkbox" class="select-checkbox" title="Select message" />
      </div>
      <div class="message-body">
        ${msg.blocks.map(renderBlock).join('\n')}
        ${msg.citations.length > 0
          ? `<div class="citations-block"><h4>Sources</h4><ol>${msg.citations.map((c) =>
              `<li><a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.title || c.url)}</a></li>`
            ).join('')}</ol></div>`
          : ''}
      </div>`;

    const checkbox = card.querySelector<HTMLInputElement>('.select-checkbox')!;
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        selectedMessageIds.add(msg.id);
        card.classList.add('selected');
      } else {
        selectedMessageIds.delete(msg.id);
        card.classList.remove('selected');
      }
    });

    container.appendChild(card);
  }

  show('preview-content');
  hide('preview-loading');
}

async function doExport() {
  if (!conversation) return;

  const format = el<HTMLSelectElement>('select-format').value as ExportFormat;
  const theme = (document.querySelector<HTMLInputElement>('input[name="pdf-theme"]:checked')?.value || 'academic') as PdfTheme;
  const selMode = el<HTMLSelectElement>('select-mode').value as SelectionMode;
  const customTitle = el<HTMLInputElement>('input-title').value.trim() || conversation.title;

  const exportSettings: ExportSettings = {
    ...settings,
    defaultPdfTheme: theme,
    paperSize: el<HTMLSelectElement>('select-paper').value as 'A4' | 'Letter',
    includeMetadata: el<HTMLInputElement>('chk-metadata').checked,
    includePageNumbers: el<HTMLInputElement>('chk-pagenum').checked,
    includeHeader: el<HTMLInputElement>('chk-header').checked,
    includeFooter: el<HTMLInputElement>('chk-footer').checked,
  };

  const btn = el('btn-export');
  btn.setAttribute('disabled', 'true');
  show('export-progress');
  el('export-progress-bar').style.width = '30%';
  el('export-progress-text').textContent = 'Generating…';

  try {
    const { runExport } = await import('../exporters/index.js');
    el('export-progress-bar').style.width = '60%';

    const result = await runExport({
      conversation,
      format,
      settings: exportSettings,
      selectionMode: selMode,
      selectedMessageIds: selMode === 'selected' ? [...selectedMessageIds] : undefined,
      fromMessageId: selMode === 'from_message' ? [...selectedMessageIds][0] : undefined,
      rangeStart: selMode === 'range' ? parseInt(el<HTMLInputElement>('range-start').value) : undefined,
      rangeEnd: selMode === 'range' ? parseInt(el<HTMLInputElement>('range-end').value) : undefined,
      customTitle,
    });

    el('export-progress-bar').style.width = '90%';
    const blob = result.isBinary
      ? new Blob([new Uint8Array(result.data as Uint8Array)], { type: result.mimeType })
      : new Blob([result.data as string], { type: result.mimeType });

    const url = URL.createObjectURL(blob);
    await api.downloads.download({ url, filename: result.filename, saveAs: false });
    URL.revokeObjectURL(url);

    el('export-progress-bar').style.width = '100%';
    el('export-progress-text').textContent = `✓ Saved as ${result.filename}`;

    setTimeout(() => {
      hide('export-progress');
      btn.removeAttribute('disabled');
    }, 2000);
  } catch (err) {
    el('export-progress-text').textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
    el('export-progress-bar').style.width = '0%';
    setTimeout(() => {
      hide('export-progress');
      btn.removeAttribute('disabled');
    }, 3000);
  }
}

el('btn-export').addEventListener('click', doExport);

el('select-format').addEventListener('change', () => {
  const format = el<HTMLSelectElement>('select-format').value;
  if (format === 'pdf') show('pdf-options');
  else hide('pdf-options');
});

el('select-mode').addEventListener('change', () => {
  const mode = el<HTMLSelectElement>('select-mode').value;
  if (mode === 'range') show('range-row');
  else hide('range-row');
});

async function initPreview() {
  settings = await loadSettings();

  const params = new URLSearchParams(location.search);
  const jobId = params.get('job');
  if (!jobId) {
    el('preview-error-msg').textContent = 'No export job specified in URL.';
    hide('preview-loading');
    show('preview-error');
    return;
  }

  try {
    const resp = (await api.runtime.sendMessage({ type: 'GET_ACTIVE_PREVIEW_JOB', jobId })) as { ok: boolean; data?: string };
    if (!resp.ok || !resp.data) {
      el('preview-error-msg').textContent = 'Export job not found or expired. Please re-extract.';
      hide('preview-loading');
      show('preview-error');
      return;
    }
    conversation = JSON.parse(resp.data) as UniversalConversation;
    el<HTMLInputElement>('input-title').value = conversation.title;
    el<HTMLSelectElement>('select-format').value = settings.defaultFormat;
    (document.querySelector(`input[name="pdf-theme"][value="${settings.defaultPdfTheme}"]`) as HTMLInputElement | null)?.click();

    renderConversation(conversation);
  } catch (err) {
    el('preview-error-msg').textContent = `Error loading conversation: ${err instanceof Error ? err.message : String(err)}`;
    hide('preview-loading');
    show('preview-error');
  }
}

initPreview();
