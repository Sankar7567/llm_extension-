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
   - Representative DOM fixture tests for all 8 dedicated adapters and the Generic fallback adapter.
   - ChatGPT coverage includes legacy role markers, transcript `data-message-role` attributes, newer role-suffixed search units, hidden duplicate exclusion, repeated identical text with distinct IDs, rich blocks, Unicode, dynamic insertion, streaming completion, empty home pages, unidentified roles, and 120-turn ordering.

3. **Export Engines (`tests/exporters/exporters.test.ts`)**
   - Validates output structure, headers, magic bytes (`%PDF-` for PDF, `PK` ZIP signature for DOCX and Markdown-with-assets ZIP), JSON schema validity, Markdown syntax, HTML safety, and plain text formatting across all 6 formats and all 3 PDF themes.
   - PDF regressions cover embedded Unicode fonts (Latin, Hindi, Telugu, currencies, math and punctuation), explicit errors for absent glyphs, rich inline styles, images, code blocks, tables, wide-table landscape pages, contents pages, and a 30-page document.
4. **Download Lifecycle (`tests/shared/download.test.ts`)**
   - Checks PDF signatures and non-empty payloads, completion polling, interrupted downloads, and object URL cleanup.

5. **Popup & Background Lifecycles**
   - `tests/popup/popup.test.ts` verifies immediate startup status, supported-platform UI rendering, and Quick Export opening the reviewable preview.
   - `tests/preview/preview.test.ts` verifies preview rendering, collapsed extraction notes outside the sidebar, all-message selection by default, deselection, and the download handoff.
   - `tests/background/background.test.ts` verifies preview payload storage, retrieval, and cleanup, plus preview URL resolution for both workspace (`dist/`) and packaged resource layouts.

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

### Verified Runs (2026-12-02)

- Firefox Developer Edition 158.0b3 loaded the built extension in a temporary profile.
- A generated multilingual PDF was downloaded through `browser.downloads`, and the helper observed the browser's `complete` state before releasing its Blob URL.
- Poppler `pdfinfo`, `pdffonts`, and `pdftotext` validated the downloaded file and embedded Devanagari/Telugu fonts.
- This smoke run used a synthetic conversation page. The interactive toolbar popup and a live authenticated AI conversation were not exercised.
- Chrome regression testing was unavailable in the test environment.
- ChatGPT extraction-to-PDF integration fixture passed; the generated PDF parsed and contained pages.
- Latest automated result: 43 tests passed; `npm run typecheck` and `npm run build` passed. `web-ext lint` reported 0 errors and 7 warnings (dynamic `innerHTML` and `Function` usage in existing output bundles). Regression coverage includes the ChatGPT streaming false positive, preview download success and failure states, selectable messages, and workspace/packaged resource layouts.
- The current live ChatGPT page was inspected in a logged-out browser session. Its conversation list is marked by `data-conversation-transcript` inside `section[aria-label="Conversation"]`; the list was empty. Firefox web-ext successfully installed the rebuilt extension in a temporary profile on `chatgpt.com`, but the authenticated multi-message workflow could not be tested because no signed-in conversation was available.
- Regression fixtures now cover the signed-in Chat/Work message-unit markers and the explicit `data-message-role` transcript generation. These fixtures are based on reported live DOM observations; they do not replace a signed-in Firefox smoke test.
- Sample PDFs are in `artifacts/pdf-samples/` and the release ZIP is `release/ai-to-pdf-firefox.zip`.
