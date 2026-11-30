import type {
  ExportFormat,
  ExportJobRequest,
  ExportResult,
  ExportSettings,
  UniversalConversation,
} from '../shared/types';
import { applySelectionToConversation } from '../core/conversation-model';
import { formatFilenameFromTemplate } from '../shared/utilities';
import { DocxExporter } from './docx/docx-exporter';
import { HtmlExporter } from './html/html-exporter';
import { JsonExporter } from './json/json-exporter';
import { MarkdownExporter } from './markdown/markdown-exporter';
import { PdfExporter } from './pdf/pdf-exporter';
import { TextExporter } from './text/text-exporter';

const EXPORTERS = {
  pdf: new PdfExporter(),
  markdown: new MarkdownExporter(),
  txt: new TextExporter(),
  html: new HtmlExporter(),
  docx: new DocxExporter(),
  json: new JsonExporter(),
};

export async function runExport(request: ExportJobRequest): Promise<ExportResult> {
  const { conversation, format, settings, selectionMode, customTitle } = request;

  const selectedConv = applySelectionToConversation(conversation, {
    mode: selectionMode,
    selectedMessageIds: request.selectedMessageIds,
    fromMessageId: request.fromMessageId,
    rangeStart: request.rangeStart,
    rangeEnd: request.rangeEnd,
    customTitle,
  });

  const exporter = EXPORTERS[format];
  if (!exporter) throw new Error(`No exporter found for format: ${format}`);

  const result = await exporter.export(selectedConv, settings, customTitle);
  const useZip = result.mimeType === 'application/zip';
  result.filename = formatFilenameFromTemplate(
    settings.filenameTemplate,
    selectedConv,
    format,
    useZip
  );
  return result;
}

export function getSupportedFormats(): ExportFormat[] {
  return Object.keys(EXPORTERS) as ExportFormat[];
}
