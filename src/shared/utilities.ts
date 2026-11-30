import type { ExportFormat, UniversalConversation } from './types';

export function generateId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function sanitizeFilename(raw: string, fallback = 'export'): string {
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 120);

  return cleaned || fallback;
}

export function getExtensionForFormat(format: ExportFormat, useZip = false): string {
  if (useZip) return 'zip';
  switch (format) {
    case 'pdf':
      return 'pdf';
    case 'markdown':
      return 'md';
    case 'txt':
      return 'txt';
    case 'html':
      return 'html';
    case 'docx':
      return 'docx';
    case 'json':
      return 'json';
  }
}

export function formatFilenameFromTemplate(
  template: string,
  conversation: Pick<UniversalConversation, 'platformName' | 'title' | 'extractedAt'>,
  format: ExportFormat,
  useZip = false
): string {
  const dateObj = new Date(conversation.extractedAt || Date.now());
  const yyyy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getDate()).padStart(2, '0');
  const hh = String(dateObj.getHours()).padStart(2, '0');
  const min = String(dateObj.getMinutes()).padStart(2, '0');

  const dateStr = `${yyyy}-${mm}-${dd}`;
  const timeStr = `${hh}-${min}`;

  const safePlatform = sanitizeFilename(conversation.platformName || 'AI_Chat', 'AI_Chat');
  const safeTitle = sanitizeFilename(conversation.title || 'Conversation', 'Conversation');

  const base = (template || '{platform}_{title}_{date}')
    .replace(/\{platform\}/gi, safePlatform)
    .replace(/\{title\}/gi, safeTitle)
    .replace(/\{date\}/gi, dateStr)
    .replace(/\{time\}/gi, timeStr);

  const sanitizedBase = sanitizeFilename(base, `${safePlatform}_${safeTitle}_${dateStr}`);
  const ext = getExtensionForFormat(format, useZip);
  return `${sanitizedBase}.${ext}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

import type { BrowserApi } from './browser-api';

export function getBrowserApi(): BrowserApi | null {
  const g = globalThis as unknown as { browser?: BrowserApi; chrome?: BrowserApi };
  return g.browser ?? g.chrome ?? null;
}

export function isExtensionContext(): boolean {
  const api = getBrowserApi();
  return Boolean(api?.runtime?.id);
}
