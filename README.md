# Universal AI Chat Exporter

A local-first, privacy-respecting **Firefox Manifest V3** browser extension that extracts conversations from major AI chat platforms and exports them into **PDF**, **Markdown (`.md` / `.zip`)**, **Plain Text (`.txt`)**, **HTML (`.html`)**, **Microsoft Word (`.docx`)**, and **JSON (`.json`)**.

---

## Table of Contents

1. [Key Features](#key-features)
2. [Architecture Overview](#architecture-overview)
3. [Supported AI Platforms](#supported-ai-platforms)
4. [Export Formats & PDF Themes](#export-formats--pdf-themes)
5. [User Interface](#user-interface)
6. [Permanent Installation in Firefox Developer Edition](#permanent-installation-in-firefox-developer-edition)
7. [Development, Build & Testing](#development-build--testing)
8. [Privacy & Security Guarantees](#privacy--security-guarantees)
9. [Dependencies & Licenses](#dependencies--licenses)
10. [Known Limitations & Troubleshooting](#known-limitations--troubleshooting)

---

## Key Features

- **100% Local Processing:** All DOM extraction, HTML/SVG sanitization, image fetching/embedding, and document generation run inside your browser. Zero external servers, zero analytics, zero third-party AI APIs.
- **Universal Conversation Data Model:** Every platform adapter normalizes extracted DOM into a single structured schema (`UniversalConversation`, `schemaVersion: "1.0"`) with typed content blocks (`heading`, `paragraph`, `code`, `table`, `image`, `ordered_list`, `unordered_list`, `quote`, `math`, `link`, `horizontal_rule`, `attachment`).
- **Rich Content Preservation:** Preserves headings, bold/italic/strikethrough/inline-code formatting, ordered & unordered nested lists, tables, fenced code blocks with language labels, mathematical notation, hyperlinks, citations, attachments, and images.
- **Image Extraction & Embedding:** Handles lazy-loaded images (`data-src`, `data-lazy-src`), responsive `srcset` (selecting the highest available resolution), SVG diagrams (sanitized via DOMPurify), and authenticated/cross-origin images via the extension's background script. Failed or oversized images are preserved as metadata with clear extraction warnings rather than silently dropped.
- **Mandatory Full-Tab Preview:** Inspect extracted messages, stats, and warnings; edit the document title; switch export formats or PDF themes; and export either the entire conversation, selected messages, from a message to the end, or a numeric message range.
- **Persistent Settings:** Preferences are stored locally in `browser.storage.local` and survive browser restarts.

---

## Architecture Overview

```mermaid
flowchart LR
  DOM["AI Chat Page DOM"] --> Content["Content Script (content.ts)"]
  Content --> Adapter["Platform Adapter (adapters/*)"]
  Adapter --> Normalizer["DOM Normalizer (normalizer.ts)"]
  Normalizer --> Model["UniversalConversation"]
  Model --> Images["Image Handler (image-handler.ts)"]
  Images --> Preview["Preview Tab (preview.html / preview.ts)"]
  Preview --> Exporters["Export Engines (exporters/*)"]
  Exporters --> Download["browser.downloads"]
```

For a deeper technical breakdown (including how to add new platform adapters or exporters), see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Project Structure

```text
universal-ai-chat-exporter/
├── manifest.json                 # Firefox Manifest V3 configuration
├── esbuild.config.mjs            # Bundler & static asset copier
├── tsconfig.json                 # TypeScript configuration
├── vitest.config.ts              # Vitest + jsdom test configuration
├── web-ext-config.cjs            # web-ext build configuration
├── src/
│   ├── adapters/                 # Isolated platform extraction adapters + registry
│   ├── background/               # MV3 event page (preview job store & CORS image fetch)
│   ├── content/                  # Content script & floating in-page export button
│   ├── core/                     # Data model, normalizer, image handler, sanitizer, progress
│   ├── exporters/                # Independent PDF, Markdown, TXT, HTML, DOCX, JSON engines
│   ├── popup/                    # Toolbar popup UI
│   ├── preview/                  # Full-tab interactive preview & selection UI
│   ├── settings/                 # Extension options & privacy page
│   ├── shared/                   # Types, message protocol, storage, utilities
│   └── assets/                   # Icons and permissively licensed DejaVu TTF fonts
├── tests/                        # Unit, adapter DOM fixture, and exporter tests
├── docs/                         # Architecture & testing documentation
└── web-ext-artifacts/            # Packaged .xpi ready for Firefox Developer Edition
```

---

## Supported AI Platforms

| Platform | Domains | Strategy |
|---|---|---|
| **ChatGPT** | `chatgpt.com`, `chat.openai.com` | `data-message-author-role`, `conversation-turn-*`, `.markdown`, virtualized list detection |
| **Claude** | `claude.ai` | `data-testid="user-message"` / `"assistant-message"`, `.font-claude-message`, `.prose` |
| **Google Gemini** | `gemini.google.com` | `user-query` / `model-response` web components, `.query-text`, `message-content` |
| **Microsoft Copilot** | `copilot.microsoft.com` | `data-content="user-message"` / `"ai-message"`, `cib-message-group` |
| **Perplexity** | `perplexity.ai`, `www.perplexity.ai` | `UserMessage` / `AnswerBody` interleaved extraction + citation links |
| **DeepSeek** | `chat.deepseek.com` | `data-role="user"` / `"assistant"`, `.chat-message-content`, `.markdown` |
| **Grok** | `grok.com`, `x.com/i/grok` | `data-message-author-role`, `MessageBubble`, `user-query` / `ai-response` |
| **Mistral Le Chat** | `chat.mistral.ai` | `data-message-role`, `UserMessage` / `AssistantMessage`, `.prose` |
| **Generic Fallback** | Any page (via toolbar) | Semantic ARIA `[role="article"]`, message-like containers, alternating role heuristic + warning |

---

## Export Formats & PDF Themes

### Six Supported Formats

1. **PDF (`.pdf`)** — Programmatic generation using `pdf-lib` with selectable text (never a screenshot), embedded PNG/JPEG images, tables, code blocks, headers, page numbers, and extraction warnings.
   - **Theme A — Academic:** Clean typography, structured hierarchy, A4 default, ideal for study notes and documentation.
   - **Theme B — Minimal:** Generous whitespace and subtle role separation for distraction-free reading.
   - **Theme C — Original:** Distinct user (blue-tinted) and assistant (green-tinted) message headers resembling a chat interface.
2. **Markdown (`.md` or `.zip`)** — Preserves headings, lists, tables, code fences, math (`$...$` / `$$...$$`), links, blockquotes, and citations. Supports **Self-contained** (inline data URLs) or **Assets ZIP** (`conversation.md` + `assets/image_N.*`).
3. **Plain Text (`.txt`)** — Clean, readable text with `[USER]` / `[PLATFORM]` headers, ASCII-aligned tables, and code delimiters.
4. **HTML (`.html`)** — Self-contained offline HTML document with responsive CSS, light/dark themes, and zero external network dependencies.
5. **Microsoft Word (`.docx`)** — Editable `.docx` document with heading styles, shaded code blocks, tables, lists, embedded images, headers, and page-numbered footers.
6. **JSON (`.json`)** — Full `UniversalConversation` object with metadata, message sequence, content blocks, citations, and extraction warnings.

---

## User Interface

- **Toolbar Popup:** Shows detected platform, conversation title, message count, format selector, progress bar with cancel button, **Preview & Export**, and **Quick Export**.
- **In-Page Floating Button:** Compact, unobtrusive **Export** pill injected on supported AI chat pages (can be toggled in Settings).
- **Full-Tab Preview:** Dedicated extension tab (`preview/preview.html`) with live message selection checkboxes, selection modes (`all`, `selected`, `from_message`, `range`), title editor, PDF theme/layout controls, stats, and warning banner.
- **Settings Page:** Accessible from the popup gear icon or `about:addons` Preferences; persists all defaults, filename templates (`{platform}_{title}_{date}`), image size limits, and per-platform toggles.

---

## Permanent Installation in Firefox Developer Edition

The packaged artifact in [web-ext-artifacts/universal_ai_chat_exporter-1.0.0.xpi](web-ext-artifacts/universal_ai_chat_exporter-1.0.0.xpi) is **unsigned** (AMO signing requires personal Mozilla Add-ons API credentials). Firefox Developer Edition allows permanent installation of unsigned `.xpi` packages:

1. Open Firefox Developer Edition and go to `about:config`.
2. Accept the warning, search for **`xpinstall.signatures.required`**, and toggle it to **`false`**.
3. Open `about:addons` (`Ctrl+Shift+A`).
4. Click the gear icon (⚙) → **Install Add-on From File…**.
5. Choose `web-ext-artifacts/universal_ai_chat_exporter-1.0.0.xpi` and click **Add**.
6. The extension is now permanently installed and persists across browser restarts.

### Signing for Standard Firefox

If you have Mozilla AMO API credentials (`AMO_JWT_ISSUER` and `AMO_JWT_SECRET`):

```bash
npm run build
npx web-ext sign --source-dir dist --artifacts-dir web-ext-artifacts --api-key="$AMO_JWT_ISSUER" --api-secret="$AMO_JWT_SECRET"
```

---

## Development, Build & Testing

```bash
# 1. Install dependencies
npm install

# 2. Type-check TypeScript
npm run typecheck

# 3. Run unit, adapter DOM fixture, and exporter tests
npm test

# 4. Build extension bundle into dist/
npm run build

# 5. Lint built extension with web-ext
npm run lint

# 6. Package .zip / .xpi into web-ext-artifacts/
npm run package
```

For test details and manual browser verification steps, see [docs/TESTING.md](docs/TESTING.md).

---

## Privacy & Security Guarantees

- **Zero Telemetry / Zero Cloud:** No conversation data is ever sent to any external server. `data_collection_permissions.required` is declared as `["none"]` in `manifest.json`.
- **Minimal Permissions:** Uses `activeTab`, `storage`, `downloads`, `scripting`, and scoped `host_permissions` for the 8 supported AI platforms (`optional_host_permissions: ["<all_urls>"]`).
- **Strict CSP:** `script-src 'self'; object-src 'none';` on all extension pages.
- **Untrusted Input Sanitization:** Webpage HTML and SVGs are sanitized with DOMPurify; unsafe URLs (`javascript:`, `data:text/html`) are blocked; filenames are sanitized against path traversal and invalid OS characters.

---

## Dependencies & Licenses

| Package | Purpose | License |
|---|---|---|
| `pdf-lib` | Programmatic PDF generation | MIT |
| `@pdf-lib/fontkit` | Custom font embedding support | MIT |
| `docx` | Microsoft Word `.docx` generation | MIT |
| `dompurify` | HTML & SVG sanitization | Apache-2.0 / MPL-2.0 |
| `jszip` | `.zip` archive creation for Markdown + assets | MIT / GPL-3.0 |
| `highlight.js` | Bundled syntax highlighting styles | BSD-3-Clause |
| `katex` | Bundled math stylesheet & fonts | MIT |
| DejaVu Fonts | Permissively licensed Unicode TTF fonts | Bitstream Vera / Arev |

Extension source code is licensed under the [MIT License](LICENSE).

---

## Known Limitations & Troubleshooting

- **Platform DOM Updates:** AI chat websites update their markup frequently. If an adapter misses messages, use the **Preview** tab to verify extraction or report the updated selector.
- **Virtualized Long Chats:** Some platforms unmount off-screen messages from the DOM. When detected, the extension emits a `VIRTUALIZED_LIST` warning so you know to scroll through the conversation before exporting.
- **Cross-Origin / Oversized Images:** Images that fail CORS/auth checks or exceed `maxImageSizeMb` (default 10 MB) are recorded as `failed` with their source URL and an extraction warning rather than silently omitted.
- **PDF Unicode Glyphs:** Standard PDF fonts (`Helvetica`, `Courier`) cover Latin-1 characters; non-Latin scripts may require embedding the bundled DejaVu TTF fonts in `PdfExporter` if needed for your locale.
