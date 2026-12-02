import type { ExportSettings, PlatformId } from './types';

export const DEFAULT_ENABLED_PLATFORMS: Record<PlatformId, boolean> = {
  chatgpt: true,
  claude: true,
  gemini: true,
  copilot: true,
  perplexity: true,
  deepseek: true,
  grok: true,
  mistral: true,
  generic: true,
};

export const DEFAULT_SETTINGS: ExportSettings = {
  defaultFormat: 'pdf',
  defaultPdfTheme: 'academic',
  paperSize: 'A4',
  orientation: 'portrait',
  autoLandscapeWideTables: true,
  marginMm: 18,
  fontSizePt: 10.5,
  includeHeader: true,
  includeFooter: true,
  includePageNumbers: true,
  includeTableOfContents: false,
  includeMetadata: true,
  embedImages: true,
  maxImageSizeMb: 10,
  markdownImageMode: 'embedded',
  htmlTheme: 'light',
  uiTheme: 'system',
  showInPageButton: true,
  filenameTemplate: '{platform}_{title}_{date}',
  enabledPlatforms: { ...DEFAULT_ENABLED_PLATFORMS },
};

const STORAGE_KEY = 'uace_settings_v1';

interface StorageAreaLike {
  get(keys: string | string[] | Record<string, unknown>): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

function getStorageArea(): StorageAreaLike | null {
  const g = globalThis as unknown as {
    browser?: { storage?: { local?: StorageAreaLike } };
    chrome?: { storage?: { local?: StorageAreaLike } };
  };
  if (g.browser?.storage?.local) return g.browser.storage.local;
  if (g.chrome?.storage?.local) return g.chrome.storage.local;
  return null;
}

export async function loadSettings(): Promise<ExportSettings> {
  const area = getStorageArea();
  if (!area) {
    return { ...DEFAULT_SETTINGS, enabledPlatforms: { ...DEFAULT_ENABLED_PLATFORMS } };
  }
  try {
    const result = await area.get(STORAGE_KEY);
    const saved = result?.[STORAGE_KEY] as Partial<ExportSettings> | undefined;
    if (!saved || typeof saved !== 'object') {
      return { ...DEFAULT_SETTINGS, enabledPlatforms: { ...DEFAULT_ENABLED_PLATFORMS } };
    }
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      enabledPlatforms: {
        ...DEFAULT_ENABLED_PLATFORMS,
        ...(saved.enabledPlatforms || {}),
      },
    };
  } catch (error) {
    console.warn('Could not read saved exporter settings; using defaults.', error);
    return { ...DEFAULT_SETTINGS, enabledPlatforms: { ...DEFAULT_ENABLED_PLATFORMS } };
  }
}

export async function saveSettings(settings: ExportSettings): Promise<void> {
  const area = getStorageArea();
  if (!area) return;
  await area.set({ [STORAGE_KEY]: settings });
}

export async function resetSettings(): Promise<ExportSettings> {
  const fresh: ExportSettings = {
    ...DEFAULT_SETTINGS,
    enabledPlatforms: { ...DEFAULT_ENABLED_PLATFORMS },
  };
  await saveSettings(fresh);
  return fresh;
}
