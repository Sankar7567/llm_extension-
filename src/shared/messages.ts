import type {
  ExportFormat,
  ExtractionProgress,
  PlatformDetectionResult,
  UniversalConversation,
} from './types';

export type ExtensionMessage =
  | { type: 'DETECT_PLATFORM' }
  | { type: 'EXTRACT_CONVERSATION'; operationId?: string; options?: { scrollHistory?: boolean } }
  | { type: 'CANCEL_EXTRACTION'; operationId?: string }
  | { type: 'START_EXPORT'; operationId: string; tabId: number; tabUrl: string; quickSelection?: boolean }
  | { type: 'CANCEL_EXPORT'; operationId: string }
  | { type: 'OPEN_PREVIEW'; operationId?: string; conversation: UniversalConversation; format?: ExportFormat; quickSelection?: boolean }
  | { type: 'GET_ACTIVE_PREVIEW_JOB'; jobId: string }
  | { type: 'CLEAR_PREVIEW_JOB'; jobId: string }
  | { type: 'FETCH_IMAGE_AS_DATA_URL'; url: string; maxBytes: number }
  | { type: 'DOWNLOAD_GENERATED_FILE'; operationId: string; bytesBase64: string; mimeType: string; filename: string }
  | { type: 'EXTRACTION_PROGRESS'; operationId: string; progress: ExtractionProgress }
  | { type: 'OPEN_SETTINGS' };

export interface DetectPlatformResponse {
  ok: boolean;
  detection?: PlatformDetectionResult;
  error?: string;
}

export interface ExtractConversationResponse {
  ok: boolean;
  conversation?: UniversalConversation;
  error?: string;
}

export interface OpenPreviewResponse {
  ok: boolean;
  jobId?: string;
  error?: string;
}

export interface FetchImageResponse {
  ok: boolean;
  dataUrl?: string;
  mimeType?: string;
  byteSize?: number;
  error?: string;
}

export interface DownloadGeneratedFileResponse {
  ok: boolean;
  error?: string;
}
