import type {
  ExportResult,
  ExportSettings,
  UniversalConversation,
} from '../../shared/types';
import type { Exporter } from '../base-exporter';

export class JsonExporter implements Exporter {
  format = 'json';

  async export(
    conversation: UniversalConversation,
    _settings: ExportSettings,
    customTitle?: string
  ): Promise<ExportResult> {
    const payload = {
      ...conversation,
      title: customTitle?.trim() || conversation.title,
      exportedWith: 'Universal AI Chat Exporter v1.0',
    };

    // Strip binary dataUrls from JSON to keep it manageable; keep status/src
    const sanitized = JSON.parse(JSON.stringify(payload, (key, value) => {
      if (key === 'dataUrl' && typeof value === 'string' && value.startsWith('data:image/')) {
        return '[embedded-binary-omitted]';
      }
      return value;
    }));

    const json = JSON.stringify(sanitized, null, 2);
    return {
      filename: '',
      mimeType: 'application/json',
      data: json,
      isBinary: false,
      warnings: [],
    };
  }
}
