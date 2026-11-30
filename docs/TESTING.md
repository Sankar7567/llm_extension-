# Testing & Verification Guide

## Automated Test Suite (`Vitest` + `jsdom`)

Run all automated tests with:

```bash
npm test
```

### Test Coverage

1. **Core & Sanitization (`tests/core/core.test.ts`)**
   - Filename sanitization and template expansion (`{platform}_{title}_{date}`)
   - URL protocol filtering (`https:` allowed, `javascript:` and `data:text/html` blocked)
   - HTML & SVG XSS sanitization via DOMPurify
   - Path traversal neutralization
   - Conversation deduplication and `DUPLICATE_DETECTED` warning generation
   - Message selection modes (`all`, `selected`, `from_message`, `range`)
   - DOM normalizer extraction of headings, inline formatting, code blocks with language, tables, lists, and lazy-loaded/`srcset` images

2. **Platform Adapters (`tests/adapters/adapters.test.ts`)**
   - Representative DOM fixture tests for all 8 dedicated adapters (ChatGPT, Claude, Gemini, Copilot, Perplexity, DeepSeek, Grok, Mistral Le Chat) and the Generic fallback adapter.

3. **Export Engines (`tests/exporters/exporters.test.ts`)**
   - Validates output structure, headers, magic bytes (`%PDF-` for PDF, `PK` ZIP signature for DOCX and Markdown-with-assets ZIP), JSON schema validity, Markdown syntax, HTML safety, and plain text formatting across all 6 formats and all 3 PDF themes.

---

## Extension Linting & Packaging

```bash
npm run typecheck   # TypeScript strict check
npm run lint        # web-ext lint --source-dir dist
npm run package     # Builds dist/ and creates web-ext-artifacts/*.zip
```

---

## Manual Firefox Developer Edition Checklist

1. Install `web-ext-artifacts/universal_ai_chat_exporter-1.0.0.xpi` (with `xpinstall.signatures.required = false` in `about:config`).
2. Open a supported AI chat page (e.g., `chatgpt.com` or `claude.ai`).
3. Verify the floating **Export** button appears and does not obstruct chat input.
4. Click the toolbar icon → verify platform detection, title, and message count.
5. Click **Preview & Export** → verify messages, code blocks, tables, images, and warnings render in the preview tab.
6. Test **Selected messages** mode and **PDF** theme switching (`Academic`, `Minimal`, `Original`).
7. Export to PDF, Markdown, TXT, HTML, DOCX, and JSON and open each downloaded file.
8. Change defaults in **Settings**, restart Firefox Developer Edition, and confirm settings and the installed extension persist.
