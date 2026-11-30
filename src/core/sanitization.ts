import DOMPurify from 'dompurify';

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export function sanitizeUrl(rawUrl: string | undefined | null): string {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  // Allow safe relative anchors or data:image/* (excluding SVG with scripts, handled separately)
  if (trimmed.startsWith('#')) return trimmed;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|bmp);base64,/i.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed, 'https://example.invalid');
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
      return '';
    }
    if (SAFE_URL_PROTOCOLS.has(parsed.protocol)) {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

export function sanitizeHtml(dirtyHtml: string): string {
  return DOMPurify.sanitize(dirtyHtml, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'textarea', 'select'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'style'],
    ALLOW_DATA_ATTR: false,
  });
}

export function sanitizeSvg(svgText: string): string {
  return DOMPurify.sanitize(svgText, {
    USE_PROFILES: { svg: true },
    FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed'],
    FORBID_ATTR: ['onload', 'onerror', 'onclick', 'onmouseover'],
  });
}

export function preventPathTraversal(pathSegment: string): string {
  return pathSegment
    .replace(/\.\./g, '_')
    .replace(/[/\\]/g, '_')
    .replace(/^\.+/, '');
}
