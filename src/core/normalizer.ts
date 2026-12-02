import type {
  CodeBlock,
  ContentBlock,
  HeadingBlock,
  ImageBlock,
  InlineRun,
  ListItemBlock,
  MathBlock,
  OrderedListBlock,
  ParagraphBlock,
  QuoteBlock,
  TableBlock,
  UnorderedListBlock,
} from '../shared/types';
import { generateId } from '../shared/utilities';
import { sanitizeSvg, sanitizeUrl } from './sanitization';

function pickHighestResFromSrcset(srcset: string | null): string | null {
  if (!srcset) return null;
  const candidates = srcset
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [url, descriptor] = part.split(/\s+/);
      let weight = 1;
      if (descriptor) {
        if (descriptor.endsWith('w')) weight = parseInt(descriptor, 10) || 1;
        else if (descriptor.endsWith('x')) weight = (parseFloat(descriptor) || 1) * 1000;
      }
      return { url, weight };
    })
    .sort((a, b) => b.weight - a.weight);
  return candidates[0]?.url ?? null;
}

export function extractBestImageSrc(img: HTMLImageElement): { src: string; isLazyLoaded: boolean } {
  const lazyAttrs = ['data-src', 'data-lazy-src', 'data-original', 'data-url'];
  let isLazyLoaded = false;
  let src = img.getAttribute('src') || '';

  if (!src || src.startsWith('data:image/gif;base64,R0lGOD') || src.includes('placeholder')) {
    for (const attr of lazyAttrs) {
      const val = img.getAttribute(attr);
      if (val) {
        src = val;
        isLazyLoaded = true;
        break;
      }
    }
  }

  const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset');
  const bestFromSrcset = pickHighestResFromSrcset(srcset);
  if (bestFromSrcset) {
    src = bestFromSrcset;
  }

  if (img.currentSrc && !img.currentSrc.startsWith('data:image/gif;base64,R0lGOD')) {
    if (!bestFromSrcset) {
      src = img.currentSrc;
    }
  }

  return { src: src.trim(), isLazyLoaded };
}

function classifyImageSourceType(img: HTMLImageElement, src: string): ImageBlock['metadata']['sourceType'] {
  const alt = (img.alt || '').toLowerCase();
  const cls = (img.className || '').toLowerCase();
  if (alt.includes('diagram') || cls.includes('mermaid') || cls.includes('diagram')) return 'diagram';
  if (alt.includes('chart') || cls.includes('chart')) return 'chart';
  if (src.includes('dalle') || src.includes('generated') || alt.includes('generated')) return 'generated';
  if (alt.includes('screenshot')) return 'screenshot';
  if (img.closest('[data-message-author-role="user"]')) return 'uploaded';
  return 'inline';
}

export function extractInlineRuns(node: Node, inherited: Partial<InlineRun> = {}): InlineRun[] {
  const runs: InlineRun[] = [];

  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? '';
      if (text.length > 0) {
        runs.push({ text, ...inherited });
      }
      continue;
    }

    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'br') {
      runs.push({ text: '\n', ...inherited });
      continue;
    }

    if (tag === 'script' || tag === 'style' || tag === 'button') {
      continue;
    }

    // Inline math inside KaTeX
    if (el.classList.contains('katex') || tag === 'math') {
      const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
      if (tex) {
        runs.push({ text: `$${tex}$`, ...inherited });
        continue;
      }
    }

    const nextStyle: Partial<InlineRun> = { ...inherited };
    if (tag === 'strong' || tag === 'b') nextStyle.bold = true;
    if (tag === 'em' || tag === 'i') nextStyle.italic = true;
    if (tag === 'code') nextStyle.code = true;
    if (tag === 'del' || tag === 's' || tag === 'strike') nextStyle.strikethrough = true;
    if (tag === 'a') {
      const safe = sanitizeUrl(el.getAttribute('href'));
      if (safe) nextStyle.href = safe;
    }

    runs.push(...extractInlineRuns(el, nextStyle));
  }

  return mergeAdjacentRuns(runs);
}

function mergeAdjacentRuns(runs: InlineRun[]): InlineRun[] {
  const merged: InlineRun[] = [];
  for (const r of runs) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.bold === r.bold &&
      prev.italic === r.italic &&
      prev.code === r.code &&
      prev.strikethrough === r.strikethrough &&
      prev.href === r.href
    ) {
      prev.text += r.text;
    } else {
      merged.push({ ...r });
    }
  }
  return merged;
}

function runsToPlainText(runs: InlineRun[]): string {
  return runs.map((r) => r.text).join('').replace(/[ \t]+/g, ' ').trim();
}

function detectCodeLanguage(preOrCode: HTMLElement): string | undefined {
  const classes = `${preOrCode.className || ''} ${preOrCode.querySelector('code')?.className || ''}`;
  const match = classes.match(/(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/i);
  if (match?.[1]) return match[1].toLowerCase();

  // Check common AI chat code header siblings/parents
  const wrapper = preOrCode.closest('pre, .code-block, [class*="code"]') ?? preOrCode.parentElement;
  const headerLang = wrapper?.querySelector('[class*="lang"], [data-language], .code-header span')?.textContent?.trim();
  if (headerLang && headerLang.length <= 24 && !headerLang.includes(' ')) {
    return headerLang.toLowerCase();
  }
  return undefined;
}

function extractTableBlock(tableEl: HTMLTableElement): TableBlock | null {
  const headers: string[] = [];
  const rows: string[][] = [];

  const theadRows = Array.from(tableEl.querySelectorAll('thead tr'));
  if (theadRows.length > 0) {
    const cells = Array.from(theadRows[0].querySelectorAll('th, td'));
    for (const c of cells) headers.push((c.textContent || '').trim());
  }

  const bodyRows = Array.from(tableEl.querySelectorAll('tbody tr'));
  const allRows = bodyRows.length > 0 ? bodyRows : Array.from(tableEl.querySelectorAll('tr'));

  for (let i = 0; i < allRows.length; i++) {
    const tr = allRows[i];
    if (theadRows.includes(tr)) continue;
    const cells = Array.from(tr.querySelectorAll('th, td')).map((c) => (c.textContent || '').trim());
    if (i === 0 && headers.length === 0 && tr.querySelectorAll('th').length > 0) {
      headers.push(...cells);
    } else if (cells.some((c) => c.length > 0)) {
      rows.push(cells);
    }
  }

  if (headers.length === 0 && rows.length === 0) return null;
  const caption = tableEl.querySelector('caption')?.textContent?.trim() || undefined;
  return { type: 'table', headers, rows, caption };
}

function extractListBlock(listEl: HTMLOListElement | HTMLUListElement): OrderedListBlock | UnorderedListBlock {
  const isOrdered = listEl.tagName.toLowerCase() === 'ol';
  const items: ListItemBlock[] = [];

  for (const child of Array.from(listEl.children)) {
    if (child.tagName.toLowerCase() !== 'li') continue;
    const li = child as HTMLLIElement;

    // Extract nested lists separately
    const nestedBlocks: ContentBlock[] = [];
    const clone = li.cloneNode(true) as HTMLLIElement;
    for (const nested of Array.from(clone.querySelectorAll(':scope > ul, :scope > ol'))) {
      nestedBlocks.push(extractListBlock(nested as HTMLOListElement | HTMLUListElement));
      nested.remove();
    }

    const runs = extractInlineRuns(clone);
    const text = runsToPlainText(runs);
    items.push({
      type: 'list_item',
      text,
      runs: runs.length > 0 ? runs : undefined,
      children: nestedBlocks.length > 0 ? nestedBlocks : undefined,
    });
  }

  if (isOrdered) {
    const startAttr = listEl.getAttribute('start');
    return {
      type: 'ordered_list',
      start: startAttr ? parseInt(startAttr, 10) || 1 : 1,
      items,
    };
  }
  return { type: 'unordered_list', items };
}

export function extractImageBlockFromImg(img: HTMLImageElement): ImageBlock | null {
  const { src, isLazyLoaded } = extractBestImageSrc(img);
  if (!src) return null;

  // Skip tiny UI icons (e.g. 16x16 avatars/favicons)
  const w = img.naturalWidth || img.width || parseInt(img.getAttribute('width') || '0', 10);
  const h = img.naturalHeight || img.height || parseInt(img.getAttribute('height') || '0', 10);
  if (w > 0 && h > 0 && w <= 24 && h <= 24 && !src.startsWith('data:image/')) {
    return null;
  }

  return {
    type: 'image',
    id: generateId('img'),
    src,
    alt: img.alt?.trim() || undefined,
    title: img.title?.trim() || undefined,
    dataUrl: src.startsWith('data:image/') ? src : undefined,
    status: src.startsWith('data:image/') ? 'embedded' : 'pending',
    metadata: {
      width: img.width || undefined,
      height: img.height || undefined,
      naturalWidth: img.naturalWidth || undefined,
      naturalHeight: img.naturalHeight || undefined,
      sourceType: classifyImageSourceType(img, src),
      isLazyLoaded,
      originalSrc: src,
    },
  };
}

export function normalizeElementToBlocks(root: HTMLElement): ContentBlock[] {
  const blocks: ContentBlock[] = [];

  const visit = (el: HTMLElement) => {
    const tag = el.tagName.toLowerCase();

    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'button' || tag === 'nav') {
      return;
    }

    // Math blocks (KaTeX display, MathJax, custom math attrs)
    if (el.classList.contains('katex-display') || el.hasAttribute('data-math-display')) {
      const tex =
        el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() ||
        el.getAttribute('data-math-display') ||
        el.textContent?.trim() ||
        '';
      if (tex) {
        blocks.push({ type: 'math', latex: tex, displayMode: true } satisfies MathBlock);
        return;
      }
    }

    // Code blocks
    if (tag === 'pre') {
      const codeEl = el.querySelector('code') || el;
      const codeText = codeEl.textContent?.replace(/\n$/, '') ?? '';
      if (codeText.trim().length > 0) {
        blocks.push({
          type: 'code',
          language: detectCodeLanguage(el),
          code: codeText,
        } satisfies CodeBlock);
      }
      return;
    }

    // Headings
    if (/^h[1-6]$/.test(tag)) {
      const level = parseInt(tag[1], 10) as 1 | 2 | 3 | 4 | 5 | 6;
      const runs = extractInlineRuns(el);
      const text = runsToPlainText(runs);
      if (text) {
        blocks.push({ type: 'heading', level, text, runs } satisfies HeadingBlock);
      }
      return;
    }

    // Lists
    if (tag === 'ol' || tag === 'ul') {
      const listBlock = extractListBlock(el as HTMLOListElement | HTMLUListElement);
      if (listBlock.items.length > 0) {
        blocks.push(listBlock);
      }
      return;
    }

    // Tables
    if (tag === 'table') {
      const tableBlock = extractTableBlock(el as HTMLTableElement);
      if (tableBlock) blocks.push(tableBlock);
      return;
    }

    // Blockquotes
    if (tag === 'blockquote') {
      const quoteContent = el.ownerDocument.createElement('div');
      for (const child of Array.from(el.childNodes)) quoteContent.appendChild(child.cloneNode(true));
      const childBlocks = normalizeElementToBlocks(quoteContent);
      const runs = extractInlineRuns(el);
      const text = runsToPlainText(runs);
      if (text || childBlocks.length > 0) {
        blocks.push({
          type: 'quote',
          text,
          runs,
          children: childBlocks.length > 0 ? childBlocks : undefined,
        } satisfies QuoteBlock);
      }
      return;
    }

    // Horizontal rule
    if (tag === 'hr') {
      blocks.push({ type: 'horizontal_rule' });
      return;
    }

    // Images
    if (tag === 'img') {
      const imgBlock = extractImageBlockFromImg(el as HTMLImageElement);
      if (imgBlock) blocks.push(imgBlock);
      return;
    }

    // Diagram SVGs (large standalone SVGs like Mermaid charts)
    if (tag === 'svg') {
      const rect = el.getBoundingClientRect?.();
      const width = rect?.width || parseFloat(el.getAttribute('width') || '0');
      const height = rect?.height || parseFloat(el.getAttribute('height') || '0');
      if (width >= 60 && height >= 40) {
        const cleanSvg = sanitizeSvg(el.outerHTML);
        const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
        blocks.push({
          type: 'image',
          id: generateId('svg'),
          src: encoded,
          alt: el.getAttribute('aria-label') || 'Diagram',
          dataUrl: encoded,
          status: 'embedded',
          metadata: {
            width,
            height,
            mimeType: 'image/svg+xml',
            sourceType: 'diagram',
          },
        });
      }
      return;
    }

    // Paragraphs
    if (tag === 'p') {
      // Check for embedded images inside <p>
      const imgs = Array.from(el.querySelectorAll('img'));
      for (const img of imgs) {
        const imgBlock = extractImageBlockFromImg(img);
        if (imgBlock) blocks.push(imgBlock);
      }
      const runs = extractInlineRuns(el);
      const text = runsToPlainText(runs);
      if (text) {
        // Detect standalone display math like $$...$$
        const mathMatch = text.match(/^\$\$([\s\S]+)\$\$$/);
        if (mathMatch) {
          blocks.push({ type: 'math', latex: mathMatch[1].trim(), displayMode: true });
        } else {
          blocks.push({ type: 'paragraph', text, runs } satisfies ParagraphBlock);
        }
      }
      return;
    }

    // Generic containers: recurse into children, or if leaf text, emit paragraph
    const children = Array.from(el.children) as HTMLElement[];
    if (children.length === 0) {
      const runs = extractInlineRuns(el);
      const text = runsToPlainText(runs);
      if (text) {
        blocks.push({ type: 'paragraph', text, runs });
      }
      return;
    }

    // Mixed text + inline elements inside a div
    let inlineBuffer: Node[] = [];
    const flushInline = () => {
      if (inlineBuffer.length === 0) return;
      const tempSpan = el.ownerDocument.createElement('span');
      for (const n of inlineBuffer) tempSpan.appendChild(n.cloneNode(true));
      const runs = extractInlineRuns(tempSpan);
      const text = runsToPlainText(runs);
      if (text) {
        blocks.push({ type: 'paragraph', text, runs });
      }
      inlineBuffer = [];
    };

    const blockTags = new Set([
      'div', 'p', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'table', 'blockquote', 'hr', 'img', 'svg', 'section', 'article', 'figure',
    ]);

    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const childEl = child as HTMLElement;
        const cTag = childEl.tagName.toLowerCase();
        if (blockTags.has(cTag) || childEl.classList.contains('katex-display')) {
          flushInline();
          visit(childEl);
        } else {
          inlineBuffer.push(child);
        }
      } else if (child.nodeType === Node.TEXT_NODE && (child.textContent || '').trim()) {
        inlineBuffer.push(child);
      }
    }
    flushInline();
  };

  visit(root);
  return blocks;
}
