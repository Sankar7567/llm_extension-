import { PDFDocument, PDFFont, PDFPage, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import 'regenerator-runtime/runtime';
import type {
  CodeBlock,
  ContentBlock,
  ExportResult,
  ExportSettings,
  ImageBlock,
  InlineRun,
  MathBlock,
  OrderedListBlock,
  PdfOptions,
  PdfTheme,
  QuoteBlock,
  TableBlock,
  UniversalConversation,
  UnorderedListBlock,
} from '../../shared/types';
import type { Exporter } from '../base-exporter';
import { getBrowserApi } from '../../shared/utilities';

/* ------------------------------------------------------------------ */
/*  Constants & helpers                                                  */
/* ------------------------------------------------------------------ */
const MM = 2.8346; // 1mm in PDF points
const A4W = 595.28;
const A4H = 841.89;
const LETTER_W = 612;
const LETTER_H = 792;

interface FontSet {
  regular: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  mono: PDFFont;
  unicodeRegular: PDFFont[];
  unicodeBold: PDFFont[];
  unicodeItalic: PDFFont[];
  unicodeMono: PDFFont[];
  indic: Map<string, { regular: PDFFont; bold: PDFFont }>;
  coverage: Map<PDFFont, Set<number>>;
  unsupportedSymbols: Set<string>;
}

interface TextRun { text: string; font: PDFFont; }

const INDIC_FONT_RANGES: Array<{ start: number; end: number; family: string }> = [
  { start: 0x0900, end: 0x097f, family: 'Devanagari' },
  { start: 0x0980, end: 0x09ff, family: 'Bengali' },
  { start: 0x0a00, end: 0x0a7f, family: 'Gurmukhi' },
  { start: 0x0a80, end: 0x0aff, family: 'Gujarati' },
  { start: 0x0b00, end: 0x0b7f, family: 'Oriya' },
  { start: 0x0b80, end: 0x0bff, family: 'Tamil' },
  { start: 0x0c00, end: 0x0c7f, family: 'Telugu' },
  { start: 0x0c80, end: 0x0cff, family: 'Kannada' },
  { start: 0x0d00, end: 0x0d7f, family: 'Malayalam' },
];

function readExtensionAssetWithXhr(url: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('GET', url, true);
    request.responseType = 'arraybuffer';
    request.timeout = 15_000;
    request.onload = () => {
      if (request.status >= 200 && request.status < 300 && request.response && Object.prototype.toString.call(request.response) === '[object ArrayBuffer]') {
        resolve(new Uint8Array(request.response as ArrayBuffer));
      } else {
        reject(new Error(`XMLHttpRequest returned HTTP ${request.status}`));
      }
    };
    request.onerror = () => reject(new Error('XMLHttpRequest network error'));
    request.onabort = () => reject(new Error('XMLHttpRequest was aborted'));
    request.ontimeout = () => reject(new Error('XMLHttpRequest timed out'));
    request.send();
  });
}

interface DrawCtx {
  page: PDFPage;
  fonts: FontSet;
  x: number;
  y: number;
  pageW: number;
  pageH: number;
  contentW: number;
  margin: number;
  fontSize: number;
  lineHeight: number;
  theme: PdfTheme;
  pdf: PDFDocument;
  pages: PDFPage[];
  options: PdfOptions;
  addPageFn: () => PDFPage;
  warnings: string[];
  tocEntries: Array<{ text: string; level: number; page: number }>;
}

type Color = { r: number; g: number; b: number };
const BLACK: Color = { r: 0.05, g: 0.05, b: 0.05 };
const DARK_GRAY: Color = { r: 0.35, g: 0.35, b: 0.35 };
const LIGHT_GRAY: Color = { r: 0.9, g: 0.9, b: 0.9 };
const CODE_BG: Color = { r: 0.95, g: 0.95, b: 0.95 };
const USER_BG: Color = { r: 0.92, g: 0.96, b: 1.0 };
const AI_BG: Color = { r: 0.94, g: 0.99, b: 0.95 };
const ACCENT_BLUE: Color = { r: 0.23, g: 0.51, b: 0.94 };
const ACCENT_GREEN: Color = { r: 0.13, g: 0.77, b: 0.37 };

function toRgb(c: Color) {
  return rgb(c.r, c.g, c.b);
}

function graphemes(text: string): string[] {
  if (typeof Intl.Segmenter !== 'undefined') {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

function allText(conversation: UniversalConversation, title: string): string {
  const parts = [title, conversation.platformName];
  const visit = (blocks: ContentBlock[]) => {
    for (const block of blocks) {
      switch (block.type) {
        case 'paragraph': case 'heading': case 'quote': case 'list_item': parts.push(block.text); break;
        case 'code': parts.push(block.code, block.language || ''); break;
        case 'math': parts.push(block.latex); break;
        case 'table': parts.push(block.caption || '', ...block.headers, ...block.rows.flat()); break;
        case 'ordered_list': case 'unordered_list':
          for (const item of block.items) { parts.push(item.text); if (item.children) visit(item.children); }
          break;
        case 'image': parts.push(block.alt || ''); break;
        case 'attachment': parts.push(block.name); break;
        case 'link': parts.push(block.text, block.href); break;
      }
    }
  };
  for (const message of conversation.messages) {
    parts.push(message.rawText, message.authorName || '');
    visit(message.blocks);
    for (const citation of message.citations) parts.push(citation.title || '', citation.url);
  }
  for (const warning of conversation.warnings) parts.push(warning.message);
  return parts.join('\n');
}

function scriptFamilies(text: string): Set<string> {
  const found = new Set<string>();
  for (const char of text) {
    const point = char.codePointAt(0)!;
    const script = INDIC_FONT_RANGES.find((range) => point >= range.start && point <= range.end);
    if (script) found.add(script.family);
  }
  return found;
}

async function readFontAsset(filename: string): Promise<Uint8Array> {
  const runtime = getBrowserApi()?.runtime;
  const urls = runtime?.getURL
    ? [
      runtime.getURL(`assets/fonts/${filename}`),
      runtime.getURL(`dist/assets/fonts/${filename}`),
    ]
    : [new URL(`../../assets/fonts/${filename}`, import.meta.url).href];
  const failures: string[] = [];

  for (const url of [...new Set(urls)]) {
    let fetchReason = 'not attempted';
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      fetchReason = error instanceof Error ? error.message : String(error);
    }

    // Firefox can abort fetch() for local extension resources. Retry through
    // XHR, then try the alternate package layout before reporting a failure.
    if (url.startsWith('moz-extension:') || url.startsWith('chrome-extension:')) {
      try {
        return await readExtensionAssetWithXhr(url);
      } catch (error) {
        const xhrReason = error instanceof Error ? error.message : String(error);
        failures.push(`${url}: fetch failed (${fetchReason}); XHR failed (${xhrReason})`);
        continue;
      }
    }
    failures.push(`${url}: fetch failed (${fetchReason})`);
  }

  throw new Error(`PDF font asset ${filename} could not be loaded. Tried ${failures.join(' | ')}`);
}

function fontCandidates(primary: PDFFont, fonts: FontSet, cluster: string): PDFFont[] {
  const fallback = primary === fonts.bold ? fonts.unicodeBold
    : primary === fonts.italic ? fonts.unicodeItalic
      : primary === fonts.mono ? fonts.unicodeMono : fonts.unicodeRegular;
  const script = Array.from(cluster).map((char) => {
    const point = char.codePointAt(0)!;
    return INDIC_FONT_RANGES.find((range) => point >= range.start && point <= range.end)?.family;
  }).find(Boolean);
  if (script) {
    const face = fonts.indic.get(script);
    const scriptFont = primary === fonts.bold ? face?.bold : face?.regular;
    if (scriptFont) return [scriptFont, primary, ...fallback.filter((font) => font !== scriptFont)];
  }
  return [primary, ...fallback];
}

function splitByFont(text: string, primary: PDFFont, fonts: FontSet): TextRun[] {
  const runs: TextRun[] = [];
  for (const cluster of graphemes(text)) {
    let selected: PDFFont | undefined;
    for (const candidate of fontCandidates(primary, fonts, cluster)) {
      const coverage = fonts.coverage.get(candidate);
      const supported = Array.from(cluster).every((char) => {
        const point = char.codePointAt(0)!;
        return point === 0x200c || point === 0x200d || (point >= 0xfe00 && point <= 0xfe0f) || !coverage || coverage.has(point);
      });
      if (!supported) continue;
      try { candidate.encodeText(cluster); selected = candidate; break; }
      catch { /* Try the next packaged font that covers this grapheme. */ }
    }
    if (!selected) {
      const points = Array.from(cluster).map((char) => `U+${char.codePointAt(0)!.toString(16).toUpperCase()}`).join(' ');
      const marker = `[${points}]`;
      fonts.unsupportedSymbols.add(points);
      const previous = runs[runs.length - 1];
      if (previous?.font === primary) previous.text += marker;
      else runs.push({ text: marker, font: primary });
      continue;
    }
    const previous = runs[runs.length - 1];
    if (previous?.font === selected) previous.text += cluster;
    else runs.push({ text: cluster, font: selected });
  }
  return runs;
}

function textWidth(text: string, font: PDFFont, fonts: FontSet, size: number): number {
  return splitByFont(text, font, fonts).reduce((width, run) => width + run.font.widthOfTextAtSize(run.text, size), 0);
}

function drawTextLine(ctx: DrawCtx, text: string, x: number, y: number, font: PDFFont, fontSize: number, color: Color) {
  let currentX = x;
  for (const run of splitByFont(text, font, ctx.fonts)) {
    ctx.page.drawText(run.text, { x: currentX, y, size: fontSize, font: run.font, color: toRgb(color) });
    currentX += run.font.widthOfTextAtSize(run.text, fontSize);
  }
}

function ensureSpace(ctx: DrawCtx, needed: number): DrawCtx {
  if (ctx.y - needed < ctx.margin * 1.5) {
    return jumpToNewPage(ctx);
  }
  return ctx;
}

function jumpToNewPage(ctx: DrawCtx): DrawCtx {
  if (ctx.options.includePageNumbers && !ctx.options.includeTableOfContents) {
    drawPageNumber(ctx);
  }
  const page = ctx.addPageFn();
  ctx.pages.push(page);
  return { ...ctx, page, y: ctx.pageH - ctx.margin };
}

function drawPageNumber(ctx: DrawCtx, pageNum = ctx.pages.length) {
  const text = `${pageNum}`;
  const fontSize = ctx.fontSize - 2;
  const textW = textWidth(text, ctx.fonts.regular, ctx.fonts, fontSize);
  drawTextLine(ctx, text, ctx.pageW / 2 - textW / 2, ctx.margin * 0.6, ctx.fonts.regular, fontSize, DARK_GRAY);
}

function wrapText(text: string, font: PDFFont, fonts: FontSet, fontSize: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = '';
  let currentWidth = 0;
  const push = () => { lines.push(current.trimEnd()); current = ''; };

  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    const tokens = paragraph.match(/\s+|[^\s]+/gu) || [];
    for (const token of tokens) {
      if (/^\s+$/u.test(token)) {
        if (current && currentWidth + textWidth(token, font, fonts, fontSize) <= maxWidth) {
          current += token;
          currentWidth += textWidth(token, font, fonts, fontSize);
        }
        continue;
      }
      const tokenWidth = textWidth(token, font, fonts, fontSize);
      if (current && currentWidth + tokenWidth > maxWidth) { push(); currentWidth = 0; }
      if (tokenWidth <= maxWidth) {
        current += token;
        currentWidth += tokenWidth;
        continue;
      }
      for (const cluster of graphemes(token)) {
        const clusterWidth = textWidth(cluster, font, fonts, fontSize);
        if (current && currentWidth + clusterWidth > maxWidth) { push(); currentWidth = 0; }
        current += cluster;
        currentWidth += clusterWidth;
      }
    }
    push();
    currentWidth = 0;
  }
  return lines.length ? lines : [''];
}

function drawTextWrapped(
  ctx: DrawCtx,
  text: string,
  opts: {
    font?: PDFFont;
    fontSize?: number;
    color?: Color;
    indent?: number;
    leading?: number;
    maxWidth?: number;
  } = {}
): DrawCtx {
  const font = opts.font ?? ctx.fonts.regular;
  const fontSize = opts.fontSize ?? ctx.fontSize;
  const color = opts.color ?? BLACK;
  const indent = opts.indent ?? 0;
  const leading = opts.leading ?? ctx.lineHeight;
  const maxWidth = opts.maxWidth ?? ctx.contentW - indent;

  const lines = wrapText(text, font, ctx.fonts, fontSize, maxWidth);
  for (const line of lines) {
    ctx = ensureSpace(ctx, fontSize + leading);
    drawTextLine(ctx, line, ctx.x + indent, ctx.y, font, fontSize, color);
    ctx = { ...ctx, y: ctx.y - fontSize - leading };
  }
  return ctx;
}

function drawInlineRunsWrapped(
  ctx: DrawCtx,
  runs: InlineRun[],
  opts: { font?: PDFFont; fontSize?: number; color?: Color; indent?: number; leading?: number } = {},
): DrawCtx {
  const baseFont = opts.font ?? ctx.fonts.regular;
  const fontSize = opts.fontSize ?? ctx.fontSize;
  const color = opts.color ?? BLACK;
  const indent = opts.indent ?? 0;
  const leading = opts.leading ?? ctx.lineHeight;
  const maxWidth = ctx.contentW - indent;
  const lines: Array<Array<{ text: string; font: PDFFont; color: Color }>> = [[]];
  let lineWidth = 0;
  const nextLine = () => { lines.push([]); lineWidth = 0; };
  const append = (text: string, font: PDFFont, textColor: Color) => {
    if (!text) return;
    const line = lines[lines.length - 1];
    const previous = line[line.length - 1];
    if (previous?.font === font && previous.color === textColor) previous.text += text;
    else line.push({ text, font, color: textColor });
    lineWidth += textWidth(text, font, ctx.fonts, fontSize);
  };

  for (const run of runs) {
    const font = run.code ? ctx.fonts.mono : run.bold ? ctx.fonts.bold : run.italic ? ctx.fonts.italic : baseFont;
    const runColor = run.href ? ACCENT_BLUE : color;
    for (const token of run.text.match(/\n|[^\S\n]+|[^\s]+/gu) || []) {
      if (token === '\n') { nextLine(); continue; }
      const tokenWidth = textWidth(token, font, ctx.fonts, fontSize);
      const whitespace = /^\s+$/u.test(token);
      if (whitespace) {
        if (lines[lines.length - 1].length && lineWidth + tokenWidth <= maxWidth) append(token, font, runColor);
        continue;
      }
      if (lineWidth && lineWidth + tokenWidth > maxWidth) nextLine();
      if (tokenWidth <= maxWidth) { append(token, font, runColor); continue; }
      for (const cluster of graphemes(token)) {
        const clusterWidth = textWidth(cluster, font, ctx.fonts, fontSize);
        if (lineWidth && lineWidth + clusterWidth > maxWidth) nextLine();
        append(cluster, font, runColor);
      }
    }
  }

  for (const fragments of lines) {
    ctx = ensureSpace(ctx, fontSize + leading);
    let x = ctx.x + indent;
    for (const fragment of fragments) {
      drawTextLine(ctx, fragment.text, x, ctx.y, fragment.font, fontSize, fragment.color);
      x += textWidth(fragment.text, fragment.font, ctx.fonts, fontSize);
    }
    ctx = { ...ctx, y: ctx.y - fontSize - leading };
  }
  return ctx;
}

/* ------------------------------------------------------------------ */
/*  Block renderers                                                      */
/* ------------------------------------------------------------------ */
async function renderImage(ctx: DrawCtx, block: ImageBlock): Promise<DrawCtx> {
  if (!block.dataUrl || block.status !== 'embedded') {
    ctx.warnings.push(`Image "${block.alt || 'untitled'}" was not embedded and appears as a placeholder.`);
    const label = `[Image: ${(block.alt || block.src).slice(0, 60)}]`;
    return drawTextWrapped(ctx, label, { font: ctx.fonts.italic, color: DARK_GRAY });
  }
  if (block.dataUrl.includes('svg+xml')) {
    ctx.warnings.push(`SVG image "${block.alt || 'untitled'}" is not supported by the PDF renderer and appears as a placeholder.`);
    return drawTextWrapped(ctx, `[SVG Image: ${(block.alt || 'diagram').slice(0, 60)}]`, {
      font: ctx.fonts.italic, color: DARK_GRAY,
    });
  }
  try {
    const base64 = block.dataUrl.split(',')[1];
    if (!base64) throw new Error('No base64 data');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const isJpeg = block.metadata.mimeType?.includes('jpeg') || block.metadata.mimeType?.includes('jpg');
    const pdfImg = isJpeg ? await ctx.pdf.embedJpg(bytes) : await ctx.pdf.embedPng(bytes);

    const maxW = ctx.contentW * (ctx.options.maxImageWidthPercent / 100);
    const scale = Math.min(1, maxW / pdfImg.width, 300 / pdfImg.height);
    const imgW = pdfImg.width * scale;
    const imgH = pdfImg.height * scale;

    ctx = ensureSpace(ctx, imgH + ctx.lineHeight * 2);
    ctx.page.drawImage(pdfImg, {
      x: ctx.x + (ctx.contentW - imgW) / 2,
      y: ctx.y - imgH,
      width: imgW,
      height: imgH,
    });
    ctx = { ...ctx, y: ctx.y - imgH - ctx.lineHeight };
    if (block.alt) {
      ctx = drawTextWrapped(ctx, block.alt, {
        font: ctx.fonts.italic,
        fontSize: ctx.fontSize - 1.5,
        color: DARK_GRAY,
        leading: ctx.lineHeight * 0.6,
      });
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    ctx.warnings.push(`Image "${block.alt || 'untitled'}" could not be embedded: ${reason}`);
    ctx = drawTextWrapped(ctx, `[Image: ${(block.alt || 'image').slice(0, 60)}]`, {
      font: ctx.fonts.italic, color: DARK_GRAY,
    });
  }
  return ctx;
}

function renderCode(ctx: DrawCtx, block: CodeBlock): DrawCtx {
  const lines = block.code.split('\n');
  const padding = 6;
  const lineH = ctx.fontSize * 1.3;
  if (block.language) {
    ctx = ensureSpace(ctx, ctx.fontSize + lineH + padding * 2);
    drawTextLine(ctx, block.language, ctx.x + padding, ctx.y - ctx.fontSize - 1, ctx.fonts.italic, ctx.fontSize - 2, DARK_GRAY);
    ctx = { ...ctx, y: ctx.y - lineH };
  }

  for (const line of lines) {
    const wrapped = wrapCodeLine(line, ctx.fonts, ctx.fontSize - 1, ctx.contentW - padding * 2);
    for (const segment of wrapped) {
      const rowH = lineH + padding * 2;
      ctx = ensureSpace(ctx, rowH);
      const rowY = ctx.y - rowH;
      ctx.page.drawRectangle({ x: ctx.x, y: rowY, width: ctx.contentW, height: rowH, color: toRgb(CODE_BG) });
      drawTextLine(ctx, segment || ' ', ctx.x + padding, ctx.y - padding - ctx.fontSize, ctx.fonts.mono, ctx.fontSize - 1, { r: 0.1, g: 0.1, b: 0.1 });
      ctx = { ...ctx, y: rowY };
    }
  }
  return { ...ctx, y: ctx.y - padding };
}

function wrapCodeLine(text: string, fonts: FontSet, fontSize: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const cluster of graphemes(text)) {
    if (line && textWidth(line + cluster, fonts.mono, fonts, fontSize) > maxWidth) {
      lines.push(line);
      line = '';
    }
    line += cluster;
  }
  lines.push(line);
  return lines;
}

function renderTable(ctx: DrawCtx, block: TableBlock): DrawCtx {
  const cols = block.rows.reduce((max, row) => Math.max(max, row.length), Math.max(block.headers.length, 1));
  const colW = ctx.contentW / cols;
  const cellPad = 4;
  const cellFontSize = ctx.fontSize - 1;
  const cellLeading = cellFontSize * 1.25;

  const renderRow = (cells: string[], isHeader: boolean, curCtx: DrawCtx): DrawCtx => {
    const cellLines = Array.from({ length: cols }, (_, i) => wrapText(cells[i] || '', isHeader ? curCtx.fonts.bold : curCtx.fonts.regular, curCtx.fonts, cellFontSize, colW - cellPad * 2));
    const linesPerPage = Math.max(1, Math.floor((curCtx.pageH - curCtx.margin * 2 - cellPad * 2) / cellLeading));
    const lineCount = Math.max(...cellLines.map((lines) => lines.length), 1);
    for (let offset = 0; offset < lineCount; offset += linesPerPage) {
      const chunkLines = Math.min(linesPerPage, lineCount - offset);
      const rowH = chunkLines * cellLeading + cellPad * 2;
      curCtx = ensureSpace(curCtx, rowH);
      const rowY = curCtx.y - rowH;
      curCtx.page.drawRectangle({
        x: curCtx.x, y: rowY, width: curCtx.contentW, height: rowH,
        color: toRgb(isHeader ? { r: 0.88, g: 0.9, b: 0.95 } : { r: 0.98, g: 0.98, b: 0.98 }),
      });
      curCtx.page.drawLine({ start: { x: curCtx.x, y: rowY }, end: { x: curCtx.x + curCtx.contentW, y: rowY }, thickness: 0.5, color: toRgb(LIGHT_GRAY) });
      for (let i = 0; i <= cols; i++) {
        const x = curCtx.x + i * colW;
        curCtx.page.drawLine({ start: { x, y: rowY }, end: { x, y: curCtx.y }, thickness: 0.5, color: toRgb(LIGHT_GRAY) });
      }
      for (let i = 0; i < cols; i++) {
        const font = isHeader ? curCtx.fonts.bold : curCtx.fonts.regular;
        cellLines[i].slice(offset, offset + chunkLines).forEach((line, lineIndex) => drawTextLine(
          curCtx, line, curCtx.x + i * colW + cellPad,
          curCtx.y - cellPad - cellFontSize - lineIndex * cellLeading,
          font, cellFontSize, BLACK,
        ));
      }
      curCtx = { ...curCtx, y: rowY };
    }
    return curCtx;
  };

  if (block.caption) ctx = drawTextWrapped(ctx, block.caption, { font: ctx.fonts.italic, color: DARK_GRAY });
  if (block.headers.length > 0) {
    ctx = renderRow(block.headers, true, ctx);
  }
  for (const row of block.rows) {
    ctx = renderRow(row, false, ctx);
  }
  return { ...ctx, y: ctx.y - ctx.lineHeight };
}

function renderMath(ctx: DrawCtx, block: MathBlock): DrawCtx {
  const label = block.displayMode ? `[Math: ${block.latex}]` : `[${block.latex}]`;
  return drawTextWrapped(ctx, label, { font: ctx.fonts.italic, color: { r: 0.3, g: 0.3, b: 0.6 } });
}

async function renderBlock(ctx: DrawCtx, block: ContentBlock): Promise<DrawCtx> {
  const spacing = ctx.lineHeight * 0.5;
  ctx = { ...ctx, y: ctx.y - spacing };

  switch (block.type) {
    case 'heading': {
      const sizes: Record<number, number> = { 1: ctx.fontSize + 6, 2: ctx.fontSize + 4, 3: ctx.fontSize + 2.5, 4: ctx.fontSize + 1.5, 5: ctx.fontSize + 0.5, 6: ctx.fontSize };
      const size = sizes[block.level] ?? ctx.fontSize;
      ctx = ensureSpace(ctx, size + ctx.lineHeight * 0.6);
      ctx.tocEntries.push({ text: block.text, level: block.level, page: ctx.pages.indexOf(ctx.page) + 1 });
      ctx = block.runs?.length
        ? drawInlineRunsWrapped(ctx, block.runs, { font: ctx.fonts.bold, fontSize: size, color: BLACK, leading: ctx.lineHeight * 0.6 })
        : drawTextWrapped(ctx, block.text, { font: ctx.fonts.bold, fontSize: size, color: BLACK, leading: ctx.lineHeight * 0.6 });
      return { ...ctx, y: ctx.y - spacing };
    }
    case 'paragraph':
      return block.runs?.length
        ? drawInlineRunsWrapped(ctx, block.runs, { leading: ctx.lineHeight * 0.7 })
        : drawTextWrapped(ctx, block.text, { leading: ctx.lineHeight * 0.7 });
    case 'code':
      return renderCode(ctx, block as CodeBlock);
    case 'math':
      return renderMath(ctx, block as MathBlock);
    case 'image':
      return renderImage(ctx, block as ImageBlock);
    case 'table':
      return renderTable(ctx, block as TableBlock);
    case 'ordered_list': {
      const ol = block as OrderedListBlock;
      for (let i = 0; i < ol.items.length; i++) {
        const item = ol.items[i];
        ctx = item.runs?.length
          ? drawInlineRunsWrapped(ctx, [{ text: `${(ol.start ?? 1) + i}. ` }, ...item.runs], { indent: 16, leading: ctx.lineHeight * 0.6 })
          : drawTextWrapped(ctx, `${(ol.start ?? 1) + i}. ${item.text}`, { indent: 16, leading: ctx.lineHeight * 0.6 });
        if (item.children) {
          for (const child of item.children) ctx = await renderBlock(ctx, child);
        }
      }
      return ctx;
    }
    case 'unordered_list': {
      const ul = block as UnorderedListBlock;
      for (const item of ul.items) {
        ctx = item.runs?.length
          ? drawInlineRunsWrapped(ctx, [{ text: '• ' }, ...item.runs], { indent: 16, leading: ctx.lineHeight * 0.6 })
          : drawTextWrapped(ctx, `• ${item.text}`, { indent: 16, leading: ctx.lineHeight * 0.6 });
        if (item.children) {
          for (const child of item.children) ctx = await renderBlock(ctx, child);
        }
      }
      return ctx;
    }
    case 'quote': {
      const qb = block as QuoteBlock;
      ctx.page.drawLine({
        start: { x: ctx.x + 4, y: ctx.y },
        end: { x: ctx.x + 4, y: ctx.y - ctx.fontSize * 2 },
        thickness: 2,
        color: toRgb(LIGHT_GRAY),
      });
      if (qb.children) {
        for (const child of qb.children) ctx = await renderBlock(ctx, child);
      } else {
        ctx = drawTextWrapped(ctx, qb.text, { indent: 14, font: ctx.fonts.italic, color: DARK_GRAY });
      }
      return ctx;
    }
    case 'horizontal_rule':
      ctx = ensureSpace(ctx, 16);
      ctx.page.drawLine({
        start: { x: ctx.x, y: ctx.y - 4 },
        end: { x: ctx.x + ctx.contentW, y: ctx.y - 4 },
        thickness: 0.5,
        color: toRgb(LIGHT_GRAY),
      });
      return { ...ctx, y: ctx.y - 16 };
    case 'link':
      return drawTextWrapped(ctx, `${block.text} (${block.href})`, { color: ACCENT_BLUE });
    case 'attachment':
      return drawTextWrapped(ctx, `📎 ${block.name}`, { font: ctx.fonts.italic, color: DARK_GRAY });
    default:
      return ctx;
  }
}

function themeColors(theme: PdfTheme, isUser: boolean): Color {
  if (theme === 'minimal') return { r: 0.98, g: 0.98, b: 0.98 };
  if (theme === 'original') return isUser ? USER_BG : AI_BG;
  return { r: 0.97, g: 0.97, b: 0.98 };
}

function hasWideTable(conversation: UniversalConversation): boolean {
  const check = (blocks: ContentBlock[]): boolean => blocks.some((block) => {
    if (block.type === 'table') return Math.max(block.headers.length, ...block.rows.map((row) => row.length), 0) >= 4;
    if ((block.type === 'ordered_list' || block.type === 'unordered_list') && block.items.some((item) => item.children && check(item.children))) return true;
    return block.type === 'quote' && Boolean(block.children && check(block.children));
  });
  return conversation.messages.some((message) => check(message.blocks));
}

function insertTableOfContents(ctx: DrawCtx): DrawCtx {
  if (!ctx.options.includeTableOfContents || ctx.tocEntries.length === 0) return ctx;
  const fontSize = ctx.fontSize - 1;
  const leading = fontSize * 1.45;
  const rows: Array<{ text: string; indent: number; page?: number; title?: boolean }> = [
    { text: 'Contents', indent: 0, title: true },
    { text: '', indent: 0 },
  ];
  for (const entry of ctx.tocEntries) {
    const indent = Math.max(0, entry.level - 1) * 10;
    const pageLabelWidth = ctx.fonts.regular.widthOfTextAtSize('000', fontSize) + 12;
    const lines = wrapText(entry.text, ctx.fonts.regular, ctx.fonts, fontSize, ctx.contentW - indent - pageLabelWidth);
    lines.forEach((text, index) => rows.push({ text, indent, page: index === lines.length - 1 ? entry.page : undefined }));
  }
  const rowsPerPage = Math.max(1, Math.floor((ctx.pageH - ctx.margin * 2) / leading));
  const tocPageCount = Math.ceil(rows.length / rowsPerPage);
  const tocPages: PDFPage[] = [];
  for (let i = 0; i < tocPageCount; i++) tocPages.push(ctx.pdf.insertPage(i, [ctx.pageW, ctx.pageH]));
  ctx.pages.unshift(...tocPages);

  rows.forEach((row, index) => {
    const pageIndex = Math.floor(index / rowsPerPage);
    const rowIndex = index % rowsPerPage;
    const pageCtx = { ...ctx, page: tocPages[pageIndex] };
    const y = ctx.pageH - ctx.margin - rowIndex * leading - (row.title ? fontSize + 2 : 0);
    const font = row.title ? ctx.fonts.bold : ctx.fonts.regular;
    const size = row.title ? fontSize + 5 : fontSize;
    drawTextLine(pageCtx, row.text, ctx.x + row.indent, y, font, size, BLACK);
    if (row.page !== undefined) {
      const pageText = String(row.page + tocPageCount);
      const pageWidth = textWidth(pageText, ctx.fonts.regular, ctx.fonts, fontSize);
      drawTextLine(pageCtx, pageText, ctx.x + ctx.contentW - pageWidth, y, ctx.fonts.regular, fontSize, DARK_GRAY);
    }
  });
  return ctx;
}

/* ------------------------------------------------------------------ */
/*  Main exporter                                                        */
/* ------------------------------------------------------------------ */
export class PdfExporter implements Exporter {
  format = 'pdf';

  async export(
    conversation: UniversalConversation,
    settings: ExportSettings,
    customTitle?: string
  ): Promise<ExportResult> {
    const opts: PdfOptions = {
      theme: settings.defaultPdfTheme,
      paperSize: settings.paperSize,
      orientation: settings.orientation,
      autoLandscapeWideTables: settings.autoLandscapeWideTables,
      marginMm: settings.marginMm,
      fontSizePt: settings.fontSizePt,
      includeHeader: settings.includeHeader,
      includeFooter: settings.includeFooter,
      includePageNumbers: settings.includePageNumbers,
      includeTableOfContents: settings.includeTableOfContents,
      includeMetadata: settings.includeMetadata,
      maxImageWidthPercent: 90,
      codeBlockWrap: false,
      tableBorders: true,
    };

    const title = customTitle?.trim() || conversation.title;
    const warnings: string[] = [];

    const pdf = await PDFDocument.create();
    pdf.registerFontkit(fontkit);

    const [regular, bold, italic, mono] = await Promise.all([
      readFontAsset('DejaVuSans.ttf').then((bytes) => pdf.embedFont(bytes, { subset: true })),
      readFontAsset('DejaVuSans-Bold.ttf').then((bytes) => pdf.embedFont(bytes, { subset: true })),
      readFontAsset('DejaVuSans-Oblique.ttf').then((bytes) => pdf.embedFont(bytes, { subset: true })),
      readFontAsset('DejaVuSansMono.ttf').then((bytes) => pdf.embedFont(bytes, { subset: true })),
    ]);
    const families = scriptFamilies(allText(conversation, title));
    const unicodeFonts: Array<{ regular: PDFFont; bold: PDFFont }> = [];
    const indic = new Map<string, { regular: PDFFont; bold: PDFFont }>();
    const coverage = new Map<PDFFont, Set<number>>();
    const loadCoverage = (bytes: Uint8Array) => {
      const parsed = fontkit.create(bytes);
      return new Set<number>(parsed.characterSet);
    };
    const baseFontFiles = ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf', 'DejaVuSans-Oblique.ttf', 'DejaVuSansMono.ttf'];
    const baseFonts = [regular, bold, italic, mono];
    for (let i = 0; i < baseFonts.length; i++) coverage.set(baseFonts[i], loadCoverage(await readFontAsset(baseFontFiles[i])));
    for (const family of families) {
      const [regularBytes, boldBytes] = await Promise.all([
        readFontAsset(`NotoSans${family}-Regular.ttf`),
        readFontAsset(`NotoSans${family}-Bold.ttf`),
      ]);
      const [unicodeRegular, unicodeBold] = await Promise.all([
        pdf.embedFont(regularBytes, { subset: true }),
        pdf.embedFont(boldBytes, { subset: true }),
      ]);
      const face = { regular: unicodeRegular, bold: unicodeBold };
      unicodeFonts.push(face);
      indic.set(family, face);
      coverage.set(unicodeRegular, loadCoverage(regularBytes));
      coverage.set(unicodeBold, loadCoverage(boldBytes));
    }
    const textForCoverage = allText(conversation, title);
    const needsSymbols = graphemes(textForCoverage).some((cluster) => Array.from(cluster).some((char) => {
      const point = char.codePointAt(0)!;
      const indic = INDIC_FONT_RANGES.some((range) => point >= range.start && point <= range.end);
      return !indic && !coverage.get(regular)?.has(point);
    }));
    const symbolFonts: PDFFont[] = [];
    if (needsSymbols) {
      for (const filename of ['NotoSansSymbols-Regular.ttf', 'NotoSansSymbols2-Regular.ttf']) {
        const bytes = await readFontAsset(filename);
        const font = await pdf.embedFont(bytes, { subset: true });
        symbolFonts.push(font);
        coverage.set(font, loadCoverage(bytes));
      }
    }
    const regularFallbacks = [...unicodeFonts.map((face) => face.regular), ...symbolFonts];
    const boldFallbacks = [...unicodeFonts.map((face) => face.bold), ...regularFallbacks];
    const fonts: FontSet = {
      regular, bold, italic, mono,
      unicodeRegular: regularFallbacks,
      unicodeBold: boldFallbacks,
      unicodeItalic: regularFallbacks,
      unicodeMono: regularFallbacks,
      indic,
      coverage,
      unsupportedSymbols: new Set<string>(),
    };

    const isLandscape = opts.orientation === 'landscape' || (opts.autoLandscapeWideTables && hasWideTable(conversation));
    const rawW = opts.paperSize === 'A4' ? A4W : LETTER_W;
    const rawH = opts.paperSize === 'A4' ? A4H : LETTER_H;
    const pageW = isLandscape ? rawH : rawW;
    const pageH = isLandscape ? rawW : rawH;
    const margin = opts.marginMm * MM;
    const contentW = pageW - margin * 2;
    const fontSize = opts.fontSizePt;
    const lineHeight = fontSize * 0.65;

    const pages: PDFPage[] = [];
    const addPageFn = (): PDFPage => {
      const p = pdf.addPage([pageW, pageH]);
      pages.push(p);
      return p;
    };

    const firstPage = addPageFn();

    let ctx: DrawCtx = {
      page: firstPage,
      fonts,
      x: margin,
      y: pageH - margin,
      pageW,
      pageH,
      contentW,
      margin,
      fontSize,
      lineHeight,
      theme: opts.theme,
      pdf,
      pages,
      options: opts,
      addPageFn,
      warnings,
      tocEntries: [],
    };

    // ── Title block ──
    ctx = drawTextWrapped(ctx, title, {
      font: bold,
      fontSize: fontSize + 7,
      color: BLACK,
      leading: lineHeight,
    });

    if (opts.includeMetadata) {
      ctx = drawTextWrapped(ctx, `${conversation.platformName}  ·  ${new Date(conversation.extractedAt).toLocaleDateString()}  ·  ${conversation.messages.length} messages`, {
        font: italic,
        fontSize: fontSize - 1,
        color: DARK_GRAY,
        leading: lineHeight * 0.6,
      });
    }

    ctx.page.drawLine({
      start: { x: margin, y: ctx.y - 4 },
      end: { x: margin + contentW, y: ctx.y - 4 },
      thickness: 0.75,
      color: toRgb({ r: 0.6, g: 0.6, b: 0.6 }),
    });
    ctx = { ...ctx, y: ctx.y - lineHeight * 2 };

    // ── Messages ──
    for (const msg of conversation.messages) {
      const isUser = msg.role === 'user';
      const roleLabel = isUser ? 'User' : conversation.platformName;
      const accentColor = isUser ? ACCENT_BLUE : ACCENT_GREEN;

      // Message header bar
      ctx = ensureSpace(ctx, fontSize + lineHeight * 2);
      if (opts.theme !== 'academic') {
        ctx.page.drawRectangle({
          x: ctx.x,
          y: ctx.y - fontSize - lineHeight,
          width: contentW,
          height: fontSize + lineHeight,
          color: toRgb(themeColors(opts.theme, isUser)),
        });
        ctx.page.drawLine({
          start: { x: ctx.x, y: ctx.y - fontSize - lineHeight },
          end: { x: ctx.x, y: ctx.y },
          thickness: 3,
          color: toRgb(accentColor),
        });
      }

      ctx = drawTextWrapped(ctx, roleLabel + (msg.timestamp ? `  ·  ${new Date(msg.timestamp).toLocaleTimeString()}` : ''), {
        font: bold,
        fontSize: fontSize + 0.5,
        color: accentColor,
        leading: lineHeight * 0.75,
      });

      for (const block of msg.blocks) {
        ctx = await renderBlock(ctx, block);
      }

      if (msg.citations.length > 0) {
        ctx = { ...ctx, y: ctx.y - lineHeight };
        ctx = drawTextWrapped(ctx, 'Sources:', { font: bold, fontSize: fontSize - 1, color: DARK_GRAY });
        for (const cit of msg.citations) {
          ctx = drawTextWrapped(ctx, `${cit.index ?? ''}. ${cit.title || cit.url}`, {
            font: italic,
            fontSize: fontSize - 1.5,
            color: { r: 0.23, g: 0.51, b: 0.94 },
            indent: 12,
          });
        }
      }

      ctx = { ...ctx, y: ctx.y - lineHeight * 1.5 };
    }

    // ── Warnings ──
    if (conversation.warnings.length > 0) {
      ctx = ensureSpace(ctx, lineHeight * 3);
      ctx = drawTextWrapped(ctx, 'Extraction Warnings:', { font: bold, fontSize: fontSize - 0.5, color: { r: 0.7, g: 0.5, b: 0 } });
      for (const w of conversation.warnings) {
        ctx = drawTextWrapped(ctx, `• ${w.message}`, {
          font: italic,
          fontSize: fontSize - 1,
          color: { r: 0.5, g: 0.4, b: 0 },
          indent: 10,
        });
        warnings.push(w.message);
      }
    }

    // ── Optional contents page, inserted after page references are known ──
    ctx = insertTableOfContents(ctx);

    // ── Page numbers ──
    if (opts.includePageNumbers && opts.includeTableOfContents) {
      for (let i = 0; i < pages.length; i++) drawPageNumber({ ...ctx, page: pages[i] }, i + 1);
    } else if (opts.includePageNumbers) {
      drawPageNumber(ctx);
    }

    // ── Headers/Footers on all pages ──
    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i];
      if (opts.includeHeader) {
        const headerText = title.length > 60 ? title.slice(0, 57) + '…' : title;
        drawTextLine({ ...ctx, page: pg }, headerText, margin, pageH - margin * 0.65, italic, fontSize - 2, DARK_GRAY);
      }
      if (opts.includeFooter) {
        drawTextLine({ ...ctx, page: pg }, `Exported from ${conversation.platformName}`, margin, margin * 0.6, italic, fontSize - 2, DARK_GRAY);
      }
    }

    for (const points of fonts.unsupportedSymbols) {
      warnings.push(`No packaged PDF font supports ${points}; rendered a Unicode code-point marker instead.`);
    }

    let pdfBytes: Uint8Array;
    try {
      pdfBytes = await pdf.save();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`PDF serialization failed: ${reason}`, { cause: error });
    }
    return {
      filename: '',
      mimeType: 'application/pdf',
      data: pdfBytes,
      isBinary: true,
      warnings,
    };
  }
}
