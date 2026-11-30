import type {
  ContentBlock,
  ExportResult,
  ExportSettings,
  UniversalConversation,
} from '../../shared/types';
import type { Exporter } from '../base-exporter';

function blockToText(block: ContentBlock, indent = ''): string {
  switch (block.type) {
    case 'heading': {
      const prefix = '#'.repeat(block.level) + ' ';
      return `\n${indent}${prefix}${block.text}\n`;
    }
    case 'paragraph':
      return `\n${indent}${block.text}\n`;
    case 'code': {
      const lang = block.language ? ` (${block.language})` : '';
      const bar = '─'.repeat(40);
      return `\n${bar}[code${lang}]\n${block.code}\n${bar}\n`;
    }
    case 'math':
      return `\n[Math: ${block.latex}]\n`;
    case 'table': {
      const cols = Math.max(block.headers.length, ...block.rows.map((r) => r.length));
      const widths: number[] = Array.from({ length: cols }, (_, i) => {
        const h = (block.headers[i] || '').length;
        const rw = block.rows.map((r) => (r[i] || '').length);
        return Math.min(40, Math.max(h, ...rw, 3));
      });
      const pad = (s: string, w: number) => s.slice(0, w).padEnd(w);
      const divider = widths.map((w) => '-'.repeat(w)).join('-+-');
      const headerLine = widths.map((w, i) => pad(block.headers[i] || '', w)).join(' | ');
      const rows = block.rows.map((r) =>
        widths.map((w, i) => pad(r[i] || '', w)).join(' | ')
      );
      return `\n${headerLine}\n${divider}\n${rows.join('\n')}\n`;
    }
    case 'image': {
      const label = block.alt || block.src.slice(0, 60);
      const status = block.status === 'embedded' ? '[embedded image]' : `[image: ${label}]`;
      return `\n${status}\n`;
    }
    case 'ordered_list': {
      return '\n' + block.items.map((item, i) => {
        const prefix = `${(block.start ?? 1) + i}. `;
        const childText = item.children
          ? item.children.map((c) => blockToText(c, indent + '   ')).join('')
          : '';
        return `${indent}${prefix}${item.text}${childText}`;
      }).join('\n') + '\n';
    }
    case 'unordered_list': {
      return '\n' + block.items.map((item) => {
        const childText = item.children
          ? item.children.map((c) => blockToText(c, indent + '  ')).join('')
          : '';
        return `${indent}- ${item.text}${childText}`;
      }).join('\n') + '\n';
    }
    case 'quote': {
      const inner = block.children
        ? block.children.map((c) => blockToText(c, '  ')).join('')
        : block.text;
      return '\n' + inner.split('\n').map((l) => `  | ${l}`).join('\n') + '\n';
    }
    case 'horizontal_rule':
      return '\n' + '─'.repeat(60) + '\n';
    case 'link':
      return `${block.text} <${block.href}>`;
    case 'attachment':
      return `\n[Attachment: ${block.name}]\n`;
    default:
      return '';
  }
}

export class TextExporter implements Exporter {
  format = 'txt';

  async export(
    conversation: UniversalConversation,
    settings: ExportSettings,
    customTitle?: string
  ): Promise<ExportResult> {
    const title = customTitle?.trim() || conversation.title;
    const divider = '='.repeat(60);
    const thinDivider = '-'.repeat(60);
    const lines: string[] = [];
    const warnings: string[] = [];

    lines.push(divider);
    lines.push(title);
    if (settings.includeMetadata) {
      lines.push(`Platform: ${conversation.platformName}`);
      lines.push(`Exported: ${new Date(conversation.extractedAt).toLocaleString()}`);
      lines.push(`URL: ${conversation.sourceUrl}`);
      lines.push(`Messages: ${conversation.messages.length}`);
    }
    lines.push(divider);
    lines.push('');

    for (const msg of conversation.messages) {
      const label =
        msg.role === 'user'
          ? 'USER'
          : msg.role === 'assistant'
            ? conversation.platformName.toUpperCase()
            : msg.role.toUpperCase();

      lines.push(`[${label}]${msg.timestamp ? ` ${new Date(msg.timestamp).toLocaleString()}` : ''}`);
      lines.push(thinDivider);

      for (const block of msg.blocks) {
        lines.push(blockToText(block));
      }

      if (msg.citations.length > 0) {
        lines.push('\nSources:');
        for (const cit of msg.citations) {
          lines.push(`  [${cit.index ?? ''}] ${cit.title || cit.url} <${cit.url}>`);
        }
      }

      if (msg.attachments.length > 0) {
        for (const att of msg.attachments) {
          lines.push(`[Attachment: ${att.name}]`);
        }
      }

      lines.push('');
    }

    if (conversation.warnings.length > 0) {
      lines.push(thinDivider);
      lines.push('EXTRACTION WARNINGS:');
      for (const w of conversation.warnings) {
        lines.push(`  - ${w.message}`);
        warnings.push(w.message);
      }
    }

    const text = lines.join('\n');
    return {
      filename: '',
      mimeType: 'text/plain;charset=utf-8',
      data: text,
      isBinary: false,
      warnings,
    };
  }
}
