import { loadSettings, resetSettings, saveSettings } from '../shared/storage';
import type { ExportFormat, ExportSettings, MarkdownImageMode, PageOrientation, PaperSize, PdfTheme, PlatformId } from '../shared/types';

const PLATFORM_LABELS: Array<{ id: PlatformId; label: string }> = [
  { id: 'chatgpt', label: 'ChatGPT' },
  { id: 'claude', label: 'Claude' },
  { id: 'gemini', label: 'Google Gemini' },
  { id: 'copilot', label: 'Microsoft Copilot' },
  { id: 'perplexity', label: 'Perplexity' },
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'grok', label: 'Grok' },
  { id: 'mistral', label: 'Mistral Le Chat' },
  { id: 'generic', label: 'Generic Fallback' },
];

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function populateForm(settings: ExportSettings) {
  el<HTMLSelectElement>('s-default-format').value = settings.defaultFormat;
  el<HTMLInputElement>('s-filename-template').value = settings.filenameTemplate;
  el<HTMLSelectElement>('s-html-theme').value = settings.htmlTheme;
  el<HTMLSelectElement>('s-md-image-mode').value = settings.markdownImageMode;
  el<HTMLInputElement>('s-inpage-btn').checked = settings.showInPageButton;

  el<HTMLSelectElement>('s-pdf-theme').value = settings.defaultPdfTheme;
  el<HTMLSelectElement>('s-paper-size').value = settings.paperSize;
  el<HTMLSelectElement>('s-orientation').value = settings.orientation;
  el<HTMLInputElement>('s-margin').value = String(settings.marginMm);
  el<HTMLInputElement>('s-font-size').value = String(settings.fontSizePt);

  el<HTMLInputElement>('s-include-meta').checked = settings.includeMetadata;
  el<HTMLInputElement>('s-include-header').checked = settings.includeHeader;
  el<HTMLInputElement>('s-include-footer').checked = settings.includeFooter;
  el<HTMLInputElement>('s-include-pagenum').checked = settings.includePageNumbers;
  el<HTMLInputElement>('s-include-toc').checked = settings.includeTableOfContents;

  el<HTMLInputElement>('s-embed-images').checked = settings.embedImages;
  el<HTMLInputElement>('s-max-img-mb').value = String(settings.maxImageSizeMb);

  const platformsEl = el('platforms-list');
  platformsEl.innerHTML = '';
  for (const p of PLATFORM_LABELS) {
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.platformId = p.id;
    cb.checked = settings.enabledPlatforms[p.id] !== false;
    label.appendChild(cb);
    label.appendChild(document.createTextNode(` ${p.label}`));
    platformsEl.appendChild(label);
  }
}

function readForm(current: ExportSettings): ExportSettings {
  const enabledPlatforms = { ...current.enabledPlatforms };
  for (const cb of Array.from(document.querySelectorAll<HTMLInputElement>('#platforms-list input[type="checkbox"]'))) {
    const id = cb.dataset.platformId as PlatformId;
    if (id) enabledPlatforms[id] = cb.checked;
  }

  return {
    ...current,
    defaultFormat: el<HTMLSelectElement>('s-default-format').value as ExportFormat,
    filenameTemplate: el<HTMLInputElement>('s-filename-template').value.trim() || '{platform}_{title}_{date}',
    htmlTheme: el<HTMLSelectElement>('s-html-theme').value as 'light' | 'dark',
    markdownImageMode: el<HTMLSelectElement>('s-md-image-mode').value as MarkdownImageMode,
    showInPageButton: el<HTMLInputElement>('s-inpage-btn').checked,

    defaultPdfTheme: el<HTMLSelectElement>('s-pdf-theme').value as PdfTheme,
    paperSize: el<HTMLSelectElement>('s-paper-size').value as PaperSize,
    orientation: el<HTMLSelectElement>('s-orientation').value as PageOrientation,
    marginMm: Math.min(40, Math.max(8, Number(el<HTMLInputElement>('s-margin').value) || 18)),
    fontSizePt: Math.min(16, Math.max(8, Number(el<HTMLInputElement>('s-font-size').value) || 10.5)),

    includeMetadata: el<HTMLInputElement>('s-include-meta').checked,
    includeHeader: el<HTMLInputElement>('s-include-header').checked,
    includeFooter: el<HTMLInputElement>('s-include-footer').checked,
    includePageNumbers: el<HTMLInputElement>('s-include-pagenum').checked,
    includeTableOfContents: el<HTMLInputElement>('s-include-toc').checked,

    embedImages: el<HTMLInputElement>('s-embed-images').checked,
    maxImageSizeMb: Math.min(50, Math.max(1, Number(el<HTMLInputElement>('s-max-img-mb').value) || 10)),
    enabledPlatforms,
  };
}

let currentSettings: ExportSettings;

async function init() {
  currentSettings = await loadSettings();
  populateForm(currentSettings);
}

el('btn-save').addEventListener('click', async () => {
  currentSettings = readForm(currentSettings);
  await saveSettings(currentSettings);
  const status = el('save-status');
  status.textContent = '✓ Saved';
  setTimeout(() => { status.textContent = ''; }, 2000);
});

el('btn-reset').addEventListener('click', async () => {
  currentSettings = await resetSettings();
  populateForm(currentSettings);
  const status = el('save-status');
  status.textContent = '✓ Reset to defaults';
  setTimeout(() => { status.textContent = ''; }, 2000);
});

init();
