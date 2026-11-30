import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type {
  CodeBlock,
  ContentBlock,
  ExportResult,
  ExportSettings,
  ImageBlock,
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

function ensureSpace(ctx: DrawCtx, needed: number): DrawCtx {
  if (ctx.y - needed < ctx.margin * 1.5) {
    return jumpToNewPage(ctx);
  }
  return ctx;
}

function jumpToNewPage(ctx: DrawCtx): DrawCtx {
  if (ctx.options.includePageNumbers) {
    drawPageNumber(ctx);
  }
  const page = ctx.addPageFn();
  ctx.pages.push(page);
  return { ...ctx, page, y: ctx.pageH - ctx.margin };
}

function drawPageNumber(ctx: DrawCtx) {
  const pageNum = ctx.pages.length;
  const text = `${pageNum}`;
  const fontSize = ctx.fontSize - 2;
  const textW = ctx.fonts.regular.widthOfTextAtSize(text, fontSize);
  ctx.page.drawText(text, {
    x: ctx.pageW / 2 - textW / 2,
    y: ctx.margin * 0.6,
    size: fontSize,
    font: ctx.fonts.regular,
    color: toRgb(DARK_GRAY),
  });
}

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    // Handle newline chars
    if (word.includes('\n')) {
      const parts = word.split('\n');
      for (let i = 0; i < parts.length; i++) {
        const test = current ? `${current} ${parts[i]}` : parts[i];
        const w = font.widthOfTextAtSize(test, fontSize);
        if (w > maxWidth && current) {
          lines.push(current);
          current = parts[i];
        } else {
          current = test;
        }
        if (i < parts.length - 1) {
          lines.push(current);
          current = '';
        }
      }
      continue;
    }
    const test = current ? `${current} ${word}` : word;
    const w = font.widthOfTextAtSize(test, fontSize);
    if (w > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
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

  const lines = wrapText(text, font, fontSize, maxWidth);
  for (const line of lines) {
    ctx = ensureSpace(ctx, fontSize + leading);
    ctx.page.drawText(line, {
      x: ctx.x + indent,
      y: ctx.y,
      size: fontSize,
      font,
      color: toRgb(color),
    });
    ctx = { ...ctx, y: ctx.y - fontSize - leading };
  }
  return ctx;
}

/* ------------------------------------------------------------------ */
/*  Block renderers                                                      */
/* ------------------------------------------------------------------ */
async function renderImage(ctx: DrawCtx, block: ImageBlock): Promise<DrawCtx> {
  if (!block.dataUrl || block.status !== 'embedded') {
    const label = `[Image: ${(block.alt || block.src).slice(0, 60)}]`;
    return drawTextWrapped(ctx, label, { font: ctx.fonts.italic, color: DARK_GRAY });
  }
  if (block.dataUrl.includes('svg+xml')) {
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
  } catch {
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
  const totalH = lines.length * lineH + padding * 2;

  ctx = ensureSpace(ctx, Math.min(totalH, ctx.pageH * 0.4) + ctx.lineHeight);

  // Background rect
  ctx.page.drawRectangle({
    x: ctx.x,
    y: ctx.y - totalH,
    width: ctx.contentW,
    height: totalH,
    color: toRgb(CODE_BG),
  });

  if (block.language) {
    ctx.page.drawText(block.language, {
      x: ctx.x + padding,
      y: ctx.y - ctx.fontSize - 1,
      size: ctx.fontSize - 2,
      font: ctx.fonts.italic,
      color: toRgb(DARK_GRAY),
    });
  }

  let codeY = ctx.y - padding - ctx.fontSize;
  for (const line of lines) {
    if (codeY < ctx.margin * 1.5) {
      ctx = jumpToNewPage(ctx);
      codeY = ctx.y - padding - ctx.fontSize;
    }
    // Truncate long lines to avoid overflow
    const maxChars = Math.floor(ctx.contentW / (ctx.fontSize * 0.6));
    const displayLine = line.length > maxChars ? line.slice(0, maxChars - 3) + '...' : line;
    ctx.page.drawText(displayLine || ' ', {
      x: ctx.x + padding,
      y: codeY,
      size: ctx.fontSize - 1,
      font: ctx.fonts.mono,
      color: toRgb({ r: 0.1, g: 0.1, b: 0.1 }),
    });
    codeY -= lineH;
  }
  return { ...ctx, y: codeY - padding };
}

function renderTable(ctx: DrawCtx, block: TableBlock): DrawCtx {
  const cols = Math.max(block.headers.length, ...block.rows.map((r) => r.length), 1);
  const colW = ctx.contentW / cols;
  const cellPad = 4;
  const rowH = ctx.fontSize + cellPad * 2 + 2;

  const renderRow = (cells: string[], isHeader: boolean, curCtx: DrawCtx): DrawCtx => {
    curCtx = ensureSpace(curCtx, rowH);
    const rowY = curCtx.y - rowH;
    // Row background
    curCtx.page.drawRectangle({
      x: curCtx.x,
      y: rowY,
      width: curCtx.contentW,
      height: rowH,
      color: toRgb(isHeader ? { r: 0.88, g: 0.9, b: 0.95 } : { r: 0.98, g: 0.98, b: 0.98 }),
    });
    // Row border
    curCtx.page.drawLine({
      start: { x: curCtx.x, y: rowY },
      end: { x: curCtx.x + curCtx.contentW, y: rowY },
      thickness: 0.5,
      color: toRgb(LIGHT_GRAY),
    });
    for (let i = 0; i < cols; i++) {
      const cellText = (cells[i] || '').replace(/\n/g, ' ');
      const maxW = colW - cellPad * 2;
      const truncated = curCtx.fonts.regular.widthOfTextAtSize(cellText, curCtx.fontSize - 1) > maxW
        ? cellText.slice(0, Math.floor(maxW / (curCtx.fontSize * 0.55))) + '…'
        : cellText;
      curCtx.page.drawText(truncated, {
        x: curCtx.x + i * colW + cellPad,
        y: rowY + cellPad + 2,
        size: curCtx.fontSize - 1,
        font: isHeader ? curCtx.fonts.bold : curCtx.fonts.regular,
        color: toRgb(BLACK),
      });
    }
    return { ...curCtx, y: rowY };
  };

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
      ctx = drawTextWrapped(ctx, block.text, { font: ctx.fonts.bold, fontSize: size, color: BLACK, leading: ctx.lineHeight * 0.6 });
      return { ...ctx, y: ctx.y - spacing };
    }
    case 'paragraph':
      return drawTextWrapped(ctx, block.text, { leading: ctx.lineHeight * 0.7 });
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
        ctx = drawTextWrapped(ctx, `${(ol.start ?? 1) + i}. ${item.text}`, {
          indent: 16,
          leading: ctx.lineHeight * 0.6,
        });
        if (item.children) {
          for (const child of item.children) ctx = await renderBlock(ctx, child);
        }
      }
      return ctx;
    }
    case 'unordered_list': {
      const ul = block as UnorderedListBlock;
      for (const item of ul.items) {
        ctx = drawTextWrapped(ctx, `• ${item.text}`, {
          indent: 16,
          leading: ctx.lineHeight * 0.6,
        });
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
      pdf.embedFont(StandardFonts.Helvetica),
      pdf.embedFont(StandardFonts.HelveticaBold),
      pdf.embedFont(StandardFonts.HelveticaOblique),
      pdf.embedFont(StandardFonts.Courier),
    ]);
    const fonts: FontSet = { regular, bold, italic, mono };

    const isLandscape = opts.orientation === 'landscape';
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

    // ── Page numbers on last page ──
    if (opts.includePageNumbers) {
      drawPageNumber(ctx);
    }

    // ── Headers/Footers on all pages ──
    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i];
      if (opts.includeHeader) {
        const headerText = title.length > 60 ? title.slice(0, 57) + '…' : title;
        pg.drawText(headerText, {
          x: margin,
          y: pageH - margin * 0.65,
          size: fontSize - 2,
          font: italic,
          color: toRgb(DARK_GRAY),
        });
      }
    }

    const pdfBytes = await pdf.save();
    return {
      filename: '',
      mimeType: 'application/pdf',
      data: pdfBytes,
      isBinary: true,
      warnings,
    };
  }
}
