import type { PlatformAdapter } from './base-adapter';
import { ChatGPTAdapter } from './chatgpt';
import { ClaudeAdapter } from './claude';
import { CopilotAdapter } from './copilot';
import { DeepSeekAdapter } from './deepseek';
import { GenericAdapter } from './generic';
import { GeminiAdapter } from './gemini';
import { GrokAdapter } from './grok';
import { MistralAdapter } from './mistral';
import { PerplexityAdapter } from './perplexity';

/** Ordered list – most specific first, GenericAdapter last */
const ADAPTERS: PlatformAdapter[] = [
  new ChatGPTAdapter(),
  new ClaudeAdapter(),
  new GeminiAdapter(),
  new CopilotAdapter(),
  new PerplexityAdapter(),
  new DeepSeekAdapter(),
  new GrokAdapter(),
  new MistralAdapter(),
  new GenericAdapter(),
];

export function getAdapterForDocument(doc: Document, url: string): PlatformAdapter | null {
  for (const adapter of ADAPTERS) {
    if (adapter.canHandle(doc, url)) return adapter;
  }
  return null;
}

export function getAllAdapters(): PlatformAdapter[] {
  return [...ADAPTERS];
}

export function getAdapterById(id: string): PlatformAdapter | undefined {
  return ADAPTERS.find((a) => a.id === id);
}
