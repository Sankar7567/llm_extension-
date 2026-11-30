import {
  AlignmentType,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  BorderStyle,
  ShadingType,
} from 'docx';
import type {
  CodeBlock,
  ContentBlock,
  ExportResult,
  ExportSettings,
  ImageBlock,
  ListItemBlock,
  MathBlock,
  OrderedListBlock,
  QuoteBlock,
  TableBlock,
  UniversalConversation,
  UnorderedListBlock,
} from '../../shared/types';
import type { Exporter } from '../base-exporter';

function dataUrlToBuffer(dataUrl: string): { data: Buffer; type: string } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
  if (!match) return null;
  const type = match[1].replace('image/svg+xml', 'image/png');
  const data = Buffer.from(match[2], 'base64');
  return { data, type };
}

function runsToTextRuns(runs: { text: string; bold?: boolean; italic?: boolean; code?: boolean; strikethrough?: boolean; href?: string }[] | undefined, fallback: string): TextRun[] {
  if (!runs || runs.length === 0) return [new TextRun({ text: fallback })];
  return runs.map((r) => new TextRun({
    text: r.text,
    bold: r.bold,
    italics: r.italic,
    strike: r.strikethrough,
    font: r.code ? 'Courier New' : undefined,
    size: r.code ? 18 : undefined,
  }));
}

function blockToParagraphs(block: ContentBlock, role: 'user' | 'assistant' | string): (Paragraph | Table)[] {
  switch (block.type) {
    case 'heading': {
      const levels: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
        1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3, 4: HeadingLevel.HEADING_4,
        5: HeadingLevel.HEADING_5, 6: HeadingLevel.HEADING_6,
      };
      return [new Paragraph({
        heading: levels[block.level] || HeadingLevel.HEADING_3,
        children: runsToTextRuns(block.runs, block.text),
      })];
    }
    case 'paragraph':
      return [new Paragraph({ children: runsToTextRuns(block.runs, block.text) })];
    case 'code': {
      const cb = block as CodeBlock;
      const lines = cb.code.split('\n');
      return lines.map((line) =>
        new Paragraph({
          children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 18 })],
          shading: { type: ShadingType.SOLID, color: 'F0F0F0', fill: 'F0F0F0' },
        })
      );
    }
    case 'math': {
      const mb = block as MathBlock;
      return [new Paragraph({
        children: [new TextRun({ text: `[Math: ${mb.latex}]`, italics: true, color: '555555' })],
      })];
    }
    case 'image': {
      const ib = block as ImageBlock;
      if (ib.dataUrl && ib.status === 'embedded') {
        const buf = dataUrlToBuffer(ib.dataUrl);
        if (buf && !buf.type.includes('svg')) {
          try {
            const imgRun = new ImageRun({
              data: buf.data,
              transformation: {
                width: Math.min(ib.metadata.width || 600, 600),
                height: Math.min(ib.metadata.height || 400, 400),
              },
              type: buf.type.includes('png') ? 'png' : buf.type.includes('gif') ? 'gif' : 'jpg',
            });
            return [new Paragraph({ children: [imgRun], alignment: AlignmentType.CENTER })];
          } catch {
            // fall through to text placeholder
          }
        }
      }
      const alt = ib.alt || ib.src.slice(0, 60);
      return [new Paragraph({
        children: [new TextRun({ text: `[Image: ${alt}]`, italics: true, color: '888888' })],
      })];
    }
    case 'table': {
      const tb = block as TableBlock;
      const allRows: TableRow[] = [];
      if (tb.headers.length > 0) {
        allRows.push(new TableRow({
          tableHeader: true,
          children: tb.headers.map((h) => new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })],
            shading: { type: ShadingType.SOLID, color: 'E8E8E8', fill: 'E8E8E8' },
          })),
        }));
      }
      for (const row of tb.rows) {
        allRows.push(new TableRow({
          children: row.map((cell) => new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: cell })] })],
          })),
        }));
      }
      return [new Table({
        rows: allRows,
        width: { size: 100, type: WidthType.PERCENTAGE },
      })];
    }
    case 'ordered_list': {
      const ol = block as OrderedListBlock;
      return ol.items.flatMap((item, i) => [
        new Paragraph({
          numbering: { reference: 'default-numbering', level: 0 },
          children: runsToTextRuns(item.runs, `${(ol.start ?? 1) + i}. ${item.text}`),
        }),
        ...(item.children?.flatMap((c) => blockToParagraphs(c, role)) ?? []),
      ]);
    }
    case 'unordered_list': {
      const ul = block as UnorderedListBlock;
      return ul.items.flatMap((item) => [
        new Paragraph({
          bullet: { level: 0 },
          children: runsToTextRuns(item.runs, item.text),
        }),
        ...(item.children?.flatMap((c) => blockToParagraphs(c, role)) ?? []),
      ]);
    }
    case 'quote': {
      const qb = block as QuoteBlock;
      const inner = qb.children?.flatMap((c) => blockToParagraphs(c, role)) ?? [
        new Paragraph({
          children: [new TextRun({ text: qb.text, italics: true })],
          indent: { left: 720 },
        }),
      ];
      return inner;
    }
    case 'horizontal_rule':
      return [new Paragraph({ border: { bottom: { color: 'CCCCCC', size: 6, style: BorderStyle.SINGLE } } })];
    case 'link':
      return [new Paragraph({
        children: [new TextRun({ text: `${block.text} (${block.href})`, color: '2563EB' })],
      })];
    case 'attachment':
      return [new Paragraph({
        children: [new TextRun({ text: `📎 Attachment: ${block.name}`, italics: true })],
      })];
    default:
      return [];
  }
}

export class DocxExporter implements Exporter {
  format = 'docx';

  async export(
    conversation: UniversalConversation,
    settings: ExportSettings,
    customTitle?: string
  ): Promise<ExportResult> {
    const title = customTitle?.trim() || conversation.title;
    const warnings: string[] = [];
    const sections: (Paragraph | Table)[] = [];

    if (settings.includeMetadata) {
      sections.push(
        new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: title })] }),
        new Paragraph({ children: [new TextRun({ text: `Platform: ${conversation.platformName}`, color: '555555' })] }),
        new Paragraph({ children: [new TextRun({ text: `Exported: ${new Date(conversation.extractedAt).toLocaleString()}`, color: '555555' })] }),
        new Paragraph({ children: [new TextRun({ text: `Source: ${conversation.sourceUrl}`, color: '555555' })] }),
        new Paragraph({ children: [new TextRun({ text: '' })] }),
      );
    } else {
      sections.push(
        new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: title })] }),
        new Paragraph({}),
      );
    }

    for (const msg of conversation.messages) {
      const isUser = msg.role === 'user';
      const roleLabel = isUser ? 'User' : conversation.platformName;
      const rolePara = new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [
          new TextRun({
            text: roleLabel,
            color: isUser ? '1E40AF' : '166534',
            bold: true,
          }),
          ...(msg.timestamp
            ? [new TextRun({ text: `  ${new Date(msg.timestamp).toLocaleString()}`, color: '888888', size: 18 })]
            : []),
        ],
        shading: {
          type: ShadingType.SOLID,
          color: isUser ? 'EBF5FF' : 'F0FDF4',
          fill: isUser ? 'EBF5FF' : 'F0FDF4',
        },
      });
      sections.push(rolePara);

      for (const block of msg.blocks) {
        const paras = blockToParagraphs(block, msg.role);
        sections.push(...paras);
      }

      if (msg.citations.length > 0) {
        sections.push(new Paragraph({ children: [new TextRun({ text: 'Sources:', bold: true })] }));
        for (const cit of msg.citations) {
          sections.push(new Paragraph({
            bullet: { level: 0 },
            children: [new TextRun({ text: `${cit.title || cit.url} (${cit.url})`, color: '2563EB' })],
          }));
        }
      }

      sections.push(new Paragraph({ border: { bottom: { color: 'DDDDDD', size: 6, style: BorderStyle.SINGLE } } }));
      sections.push(new Paragraph({}));
    }

    if (conversation.warnings.length > 0) {
      sections.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun({ text: 'Extraction Warnings' })] }));
      for (const w of conversation.warnings) {
        sections.push(new Paragraph({ bullet: { level: 0 }, children: [new TextRun({ text: w.message, italics: true })] }));
        warnings.push(w.message);
      }
    }

    const doc = new Document({
      title,
      description: `Exported from ${conversation.platformName} by Universal AI Chat Exporter`,
      numbering: {
        config: [{
          reference: 'default-numbering',
          levels: [{ level: 0, format: 'decimal', text: '%1.', alignment: AlignmentType.START }],
        }],
      },
      sections: [{
        properties: {
          page: {
            margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 },
          },
        },
        headers: settings.includeHeader ? {
          default: new Header({
            children: [new Paragraph({
              children: [
                new TextRun({ text: `${title}  `, color: '555555' }),
                new TextRun({ text: conversation.platformName, color: '888888' }),
              ],
              alignment: AlignmentType.RIGHT,
            })],
          }),
        } : undefined,
        footers: settings.includeFooter ? {
          default: new Footer({
            children: [new Paragraph({
              alignment: AlignmentType.CENTER,
              children: settings.includePageNumbers ? [
                new TextRun({ text: 'Page ' }),
                new TextRun({ children: [PageNumber.CURRENT] }),
                new TextRun({ text: ' of ' }),
                new TextRun({ children: [PageNumber.TOTAL_PAGES] }),
              ] : [new TextRun({ text: 'Universal AI Chat Exporter', color: '888888' })],
            })],
          }),
        } : undefined,
        children: sections,
      }],
    });

    const buffer = await Packer.toBuffer(doc);
    return {
      filename: '',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      data: new Uint8Array(buffer),
      isBinary: true,
      warnings,
    };
  }
}
