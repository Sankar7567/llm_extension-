import type {
  ExportFormat,
  ExtractionProgress,
  PlatformDetectionResult,
  UniversalConversation,
} from './types';

export type ExtensionMessage =
  | { type: 'DETECT_PLATFORM' }
  | { type: 'EXTRACT_CONVERSATION'; options?: { scrollHistory?: boolean } }
  | { type: 'CANCEL_EXTRACTION' }
  | { type: 'OPEN_PREVIEW'; conversation: UniversalConversation; format?: ExportFormat }
  | { type: 'GET_ACTIVE_PREVIEW_JOB'; jobId: string }
  | { type: 'CLEAR_PREVIEW_JOB'; jobId: string }
  | { type: 'FETCH_IMAGE_AS_DATA_URL'; url: string; maxBytes: number }
  | { type: 'EXTRACTION_PROGRESS'; progress: ExtractionProgress }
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
