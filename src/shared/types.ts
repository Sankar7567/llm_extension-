export type PlatformId =
  | 'chatgpt'
  | 'claude'
  | 'gemini'
  | 'copilot'
  | 'perplexity'
  | 'deepseek'
  | 'grok'
  | 'mistral'
  | 'generic';

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export type ExportFormat = 'pdf' | 'markdown' | 'txt' | 'html' | 'docx' | 'json';

export type PdfTheme = 'academic' | 'minimal' | 'original';

export type PaperSize = 'A4' | 'Letter';

export type PageOrientation = 'portrait' | 'landscape';

export type MarkdownImageMode = 'embedded' | 'assets';

export type SelectionMode = 'all' | 'selected' | 'from_message' | 'range';

export type ContentBlockType =
  | 'paragraph'
  | 'heading'
  | 'ordered_list'
  | 'unordered_list'
  | 'list_item'
  | 'code'
  | 'table'
  | 'image'
  | 'quote'
  | 'math'
  | 'link'
  | 'horizontal_rule'
  | 'attachment'
  | 'unknown';

export interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strikethrough?: boolean;
  href?: string;
}

export interface ParagraphBlock {
  type: 'paragraph';
  text: string;
  runs?: InlineRun[];
}

export interface HeadingBlock {
  type: 'heading';
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  runs?: InlineRun[];
}

export interface ListItemBlock {
  type: 'list_item';
  text: string;
  runs?: InlineRun[];
  children?: ContentBlock[];
}

export interface OrderedListBlock {
  type: 'ordered_list';
  start?: number;
  items: ListItemBlock[];
}

export interface UnorderedListBlock {
  type: 'unordered_list';
  items: ListItemBlock[];
}

export interface CodeBlock {
  type: 'code';
  language?: string;
  code: string;
  filename?: string;
}

export interface TableBlock {
  type: 'table';
  headers: string[];
  rows: string[][];
  caption?: string;
}

export interface ImageMetadata {
  width?: number;
  height?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  mimeType?: string;
  byteSize?: number;
  sourceType: 'generated' | 'uploaded' | 'diagram' | 'chart' | 'screenshot' | 'inline' | 'unknown';
  isLazyLoaded?: boolean;
  originalSrc?: string;
}

export interface ImageBlock {
  type: 'image';
  id: string;
  src: string;
  alt?: string;
  title?: string;
  dataUrl?: string;
  status: 'pending' | 'embedded' | 'failed' | 'metadata_only';
  error?: string;
  metadata: ImageMetadata;
}

export interface QuoteBlock {
  type: 'quote';
  text: string;
  runs?: InlineRun[];
  children?: ContentBlock[];
}

export interface MathBlock {
  type: 'math';
  latex: string;
  displayMode: boolean;
  fallbackText?: string;
}

export interface LinkBlock {
  type: 'link';
  text: string;
  href: string;
  title?: string;
}

export interface HorizontalRuleBlock {
  type: 'horizontal_rule';
}

export interface AttachmentBlock {
  type: 'attachment';
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  url?: string;
}

export interface UnknownBlock {
  type: 'unknown';
  rawText: string;
  tagName?: string;
}

export type ContentBlock =
  | ParagraphBlock
  | HeadingBlock
  | OrderedListBlock
  | UnorderedListBlock
  | ListItemBlock
  | CodeBlock
  | TableBlock
  | ImageBlock
  | QuoteBlock
  | MathBlock
  | LinkBlock
  | HorizontalRuleBlock
  | AttachmentBlock
  | UnknownBlock;

export interface Citation {
  id: string;
  index?: number;
  title?: string;
  url: string;
  snippet?: string;
}

export interface ExtractionWarning {
  code:
    | 'INCOMPLETE_EXTRACTION'
    | 'VIRTUALIZED_LIST'
    | 'IMAGE_FETCH_FAILED'
    | 'IMAGE_TOO_LARGE'
    | 'IMAGE_UNSUPPORTED_MIME'
    | 'DUPLICATE_DETECTED'
    | 'FALLBACK_ADAPTER'
    | 'PARTIAL_DOM'
    | 'PARSE_WARNING';
  message: string;
  messageId?: string;
  details?: string;
}

/** Content-free diagnostics for understanding adapter detection and extraction results. */
export interface ExtractionDiagnostics {
  pageDetected: boolean;
  conversationDetected: boolean;
  messageContainerFound: boolean;
  userMessagesFound: number;
  assistantMessagesFound: number;
  totalUniqueMessages: number;
  durationMs: number;
  warnings: string[];
  /** Sanitized structural counts; never includes message text or identifiers. */
  candidateTurnCount?: number;
  unknownRoleCandidateCount?: number;
}

export interface ConversationMessage {
  id: string;
  role: MessageRole;
  sequence: number;
  timestamp?: string;
  authorName?: string;
  blocks: ContentBlock[];
  citations: Citation[];
  attachments: AttachmentBlock[];
  rawText: string;
}

export interface ConversationStats {
  totalMessages: number;
  userMessages: number;
  assistantMessages: number;
  imageCount: number;
  embeddedImageCount: number;
  failedImageCount: number;
  codeBlockCount: number;
  tableCount: number;
  mathCount: number;
  linkCount: number;
  citationCount: number;
}

export interface UniversalConversation {
  schemaVersion: '1.0';
  id: string;
  title: string;
  platform: PlatformId;
  platformName: string;
  sourceUrl: string;
  extractedAt: string;
  isComplete: boolean;
  messages: ConversationMessage[];
  warnings: ExtractionWarning[];
  stats: ConversationStats;
  extractionDiagnostics?: ExtractionDiagnostics;
}

export interface PdfOptions {
  theme: PdfTheme;
  paperSize: PaperSize;
  orientation: PageOrientation;
  autoLandscapeWideTables: boolean;
  marginMm: number;
  fontSizePt: number;
  includeHeader: boolean;
  includeFooter: boolean;
  includePageNumbers: boolean;
  includeTableOfContents: boolean;
  includeMetadata: boolean;
  maxImageWidthPercent: number;
  codeBlockWrap: boolean;
  tableBorders: boolean;
}

export interface ExportSettings {
  defaultFormat: ExportFormat;
  defaultPdfTheme: PdfTheme;
  paperSize: PaperSize;
  orientation: PageOrientation;
  autoLandscapeWideTables: boolean;
  marginMm: number;
  fontSizePt: number;
  includeHeader: boolean;
  includeFooter: boolean;
  includePageNumbers: boolean;
  includeTableOfContents: boolean;
  includeMetadata: boolean;
  embedImages: boolean;
  maxImageSizeMb: number;
  markdownImageMode: MarkdownImageMode;
  htmlTheme: 'light' | 'dark';
  uiTheme: 'light' | 'dark' | 'system';
  showInPageButton: boolean;
  filenameTemplate: string;
  enabledPlatforms: Record<PlatformId, boolean>;
}

export interface ExportJobRequest {
  conversation: UniversalConversation;
  format: ExportFormat;
  settings: ExportSettings;
  selectionMode: SelectionMode;
  selectedMessageIds?: string[];
  fromMessageId?: string;
  rangeStart?: number;
  rangeEnd?: number;
  customTitle?: string;
}

export interface ExportResult {
  filename: string;
  mimeType: string;
  data: Uint8Array | string;
  isBinary: boolean;
  warnings: string[];
}

export interface ExtractionProgress {
  stage: 'detecting' | 'scrolling' | 'extracting' | 'normalizing' | 'images' | 'done' | 'error' | 'cancelled';
  percent: number;
  message: string;
  extractedMessages?: number;
  processedImages?: number;
  totalImages?: number;
}

export interface PlatformDetectionResult {
  supported: boolean;
  platform: PlatformId;
  platformName: string;
  conversationTitle?: string;
  messageCount?: number;
  reason?: string;
}
