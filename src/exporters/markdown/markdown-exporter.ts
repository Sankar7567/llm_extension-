import JSZip from 'jszip';
import type {
  CodeBlock,
  ContentBlock,
  ExportResult,
  ExportSettings,
  HeadingBlock,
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

function escMd(text: string): string {
  return text.replace(/([\\`*_{}\[\]()#+\-.!|])/g, '\\$1');
}

function runsToMd(runs: { text: string; bold?: boolean; italic?: boolean; code?: boolean; strikethrough?: boolean; href?: string }[] | undefined, fallbackText: string): string {
  if (!runs || runs.length === 0) return escMd(fallbackText);
  return runs.map((r) => {
    let t = r.code ? `\`${r.text}\`` : escMd(r.text);
    if (r.bold) t = `**${t}**`;
    if (r.italic) t = `_${t}_`;
    if (r.strikethrough) t = `~~${t}~~`;
    if (r.href) t = `[${t}](${r.href})`;
    return t;
  }).join('');
}

function listItemToMd(item: ListItemBlock, prefix: string, depth: number): string {
  const indent = '  '.repeat(depth);
  let line = `${indent}${prefix} ${runsToMd(item.runs, item.text)}\n`;
  if (item.children) {
    for (const child of item.children) {
      line += blockToMd(child, depth + 1);
    }
  }
  return line;
}

function tableToMd(block: TableBlock): string {
  const cols = Math.max(block.headers.length, ...block.rows.map((r) => r.length));
  if (cols === 0) return '';

  const padRow = (cells: string[]) => {
    while (cells.length < cols) cells.push('');
    return cells.map((c) => c.replace(/\|/g, '\\|').replace(/\n/g, ' ')).join(' | ');
  };

  const headerLine = `| ${padRow([...block.headers])} |`;
  const divider = `| ${Array(cols).fill('---').join(' | ')} |`;
  const rows = block.rows.map((r) => `| ${padRow([...r])} |`).join('\n');
  return `${headerLine}\n${divider}\n${rows}`;
}

function blockToMd(block: ContentBlock, depth = 0, assetMap?: Map<string, string>): string {
  switch (block.type) {
    case 'heading':
      return `${'#'.repeat((block as HeadingBlock).level)} ${runsToMd((block as HeadingBlock).runs, (block as HeadingBlock).text)}\n`;
    case 'paragraph':
      return `${runsToMd(block.runs, block.text)}\n`;
    case 'code': {
      const cb = block as CodeBlock;
      const lang = cb.language || '';
      return `\`\`\`${lang}\n${cb.code}\n\`\`\`\n`;
    }
    case 'math': {
      const mb = block as MathBlock;
      if (mb.displayMode) return `$$\n${mb.latex}\n$$\n`;
      return `$${mb.latex}$`;
    }
    case 'table':
      return tableToMd(block as TableBlock) + '\n';
    case 'image': {
      const ib = block as ImageBlock;
      const assetPath = assetMap?.get(ib.id);
      const src = assetPath || ib.dataUrl || ib.src;
      const alt = escMd(ib.alt || 'image');
      return `![${alt}](${src})\n`;
    }
    case 'ordered_list': {
      const ol = block as OrderedListBlock;
      return ol.items.map((item, i) => listItemToMd(item, `${(ol.start ?? 1) + i}.`, depth)).join('') + '\n';
    }
    case 'unordered_list': {
      const ul = block as UnorderedListBlock;
      return ul.items.map((item) => listItemToMd(item, '-', depth)).join('') + '\n';
    }
    case 'quote': {
      const qb = block as QuoteBlock;
      const inner = qb.children
        ? qb.children.map((c) => blockToMd(c, depth, assetMap)).join('\n')
        : runsToMd(qb.runs, qb.text);
      return inner.split('\n').map((l) => `> ${l}`).join('\n') + '\n';
    }
    case 'horizontal_rule':
      return '---\n';
    case 'link':
      return `[${escMd(block.text)}](${block.href})\n`;
    case 'attachment':
      return `📎 *Attachment: ${escMd(block.name)}*\n`;
    default:
      return block.type !== 'unknown' ? '' : `${(block as { rawText?: string }).rawText || ''}\n`;
  }
}

function parseDataUrl(dataUrl: string): { ext: string; bytes: Uint8Array } | null {
  const b64Match = dataUrl.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
  if (b64Match) {
    const ext = b64Match[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const bin = atob(b64Match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { ext, bytes };
  }
  const svgMatch = dataUrl.match(/^data:image\/svg\+xml;charset=utf-8,(.+)$/);
  if (svgMatch) {
    return { ext: 'svg', bytes: new TextEncoder().encode(decodeURIComponent(svgMatch[1])) };
  }
  return null;
}

export class MarkdownExporter implements Exporter {
  format = 'markdown';

  async export(
    conversation: UniversalConversation,
    settings: ExportSettings,
    customTitle?: string
  ): Promise<ExportResult> {
    const title = customTitle?.trim() || conversation.title;
    const warnings: string[] = [];
    const lines: string[] = [];

    const useAssetsZip = settings.markdownImageMode === 'assets';
    const assetMap = new Map<string, string>();
    const assetFiles: Array<{ path: string; bytes: Uint8Array }> = [];

    if (useAssetsZip) {
      let idx = 1;
      for (const msg of conversation.messages) {
        for (const b of msg.blocks) {
          if (b.type === 'image' && b.dataUrl && b.status === 'embedded') {
            const parsed = parseDataUrl(b.dataUrl);
            if (parsed) {
              const relPath = `assets/image_${idx++}.${parsed.ext}`;
              assetMap.set(b.id, relPath);
              assetFiles.push({ path: relPath, bytes: parsed.bytes });
            }
          }
        }
      }
    }

    if (settings.includeMetadata) {
      lines.push(`# ${title}\n`);
      lines.push(`**Platform:** ${conversation.platformName}  `);
      lines.push(`**Exported:** ${new Date(conversation.extractedAt).toLocaleString()}  `);
      lines.push(`**URL:** ${conversation.sourceUrl}  `);
      lines.push(`**Messages:** ${conversation.messages.length}\n`);
      lines.push('---\n');
    } else {
      lines.push(`# ${title}\n`);
    }

    for (const msg of conversation.messages) {
      const roleLabel = msg.role === 'user' ? '**User**' : `**${conversation.platformName}**`;
      lines.push(`## ${roleLabel}`);
      if (msg.timestamp) {
        lines.push(`*${new Date(msg.timestamp).toLocaleString()}*\n`);
      }

      for (const block of msg.blocks) {
        lines.push(blockToMd(block, 0, assetMap));
      }

      if (msg.citations.length > 0) {
        lines.push('\n**Sources:**');
        for (const cit of msg.citations) {
          lines.push(`- [${escMd(cit.title || cit.url)}](${cit.url})`);
        }
      }

      if (msg.attachments.length > 0) {
        for (const att of msg.attachments) {
          lines.push(`📎 *Attachment: ${escMd(att.name)}*`);
        }
      }

      lines.push('\n---\n');
    }

    if (conversation.warnings.length > 0) {
      lines.push('\n> **Extraction Warnings:**');
      for (const w of conversation.warnings) {
        lines.push(`> - ${w.message}`);
        warnings.push(w.message);
      }
    }

    const md = lines.join('\n');
    if (useAssetsZip && assetFiles.length > 0) {
      const zip = new JSZip();
      zip.file('conversation.md', md);
      for (const f of assetFiles) {
        zip.file(f.path, f.bytes);
      }
      const zipBytes = await zip.generateAsync({ type: 'uint8array' });
      return {
        filename: '',
        mimeType: 'application/zip',
        data: zipBytes,
        isBinary: true,
        warnings,
      };
    }

    return {
      filename: '',
      mimeType: 'text/markdown;charset=utf-8',
      data: md,
      isBinary: false,
      warnings,
    };
  }
}
