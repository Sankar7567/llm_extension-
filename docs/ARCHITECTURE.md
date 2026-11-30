# Architecture Guide — Universal AI Chat Exporter

## 1. Design Principles

1. **Separation of Concerns:** Platform-specific DOM selectors live exclusively inside `src/adapters/*`. Export engines (`src/exporters/*`) only consume the normalized `UniversalConversation` model and never touch `document` or platform selectors.
2. **Local-First Execution:** No background network calls to external services. The only network requests the extension ever makes are optional `fetch()` calls to retrieve images referenced in the active conversation.
3. **Firefox Manifest V3 Compatibility:** Uses `background.scripts` (event page) in `manifest.json` rather than Chrome-only `service_worker`, and wraps `browser` / `chrome` via `getBrowserApi()`.

---

## 2. Message Passing Protocol

Defined in [src/shared/messages.ts](../src/shared/messages.ts):

| Message Type | Sender → Receiver | Purpose |
|---|---|---|
| `DETECT_PLATFORM` | Popup → Content | Returns `PlatformDetectionResult` for the active tab |
| `EXTRACT_CONVERSATION` | Popup → Content | Runs adapter + normalizer + image handler |
| `EXTRACTION_PROGRESS` | Content → Popup | Streams `ExtractionProgress` updates (`percent`, `stage`, `message`) |
| `CANCEL_EXTRACTION` | Popup → Content | Signals `ProgressManager.cancel()` |
| `OPEN_PREVIEW` | Popup/Content → Background | Stores conversation in memory (`previewJobs` Map) and opens `preview/preview.html?job=...` |
| `GET_ACTIVE_PREVIEW_JOB` | Preview → Background | Retrieves temporary conversation JSON for rendering |
| `CLEAR_PREVIEW_JOB` | Preview → Background | Discards temporary conversation data from memory |
| `FETCH_IMAGE_AS_DATA_URL` | Content → Background | Fetches cross-origin images with extension host permissions & size/MIME validation |
| `OPEN_SETTINGS` | Popup → Background | Opens `settings/settings.html` |

---

## 3. Adding a New Platform Adapter

1. Create `src/adapters/<platform>.ts` extending `BasePlatformAdapter` (or implementing `PlatformAdapter`).
2. Implement `canHandle(doc, url)` and `findRawMessages(doc)` using semantic attributes (`data-*`, ARIA roles) first and CSS class fallbacks second.
3. Register the instance in `ADAPTERS` in [src/adapters/registry.ts](../src/adapters/registry.ts) **before** `GenericAdapter`.
4. Add the platform ID to `PlatformId` in [src/shared/types.ts](../src/shared/types.ts), `DEFAULT_ENABLED_PLATFORMS` in [src/shared/storage.ts](../src/shared/storage.ts), and `PLATFORM_LABELS` in [src/settings/settings.ts](../src/settings/settings.ts).
5. Add the domain to `host_permissions` and `content_scripts.matches` in [manifest.json](../manifest.json).
6. Add a representative DOM fixture test in [tests/adapters/adapters.test.ts](../tests/adapters/adapters.test.ts).

---

## 4. Adding a New Export Format

1. Create `src/exporters/<format>/<format>-exporter.ts` implementing the `Exporter` interface from [src/exporters/base-exporter.ts](../src/exporters/base-exporter.ts).
2. Register it in `EXPORTERS` in [src/exporters/index.ts](../src/exporters/index.ts).
3. Add the format key to `ExportFormat` in [src/shared/types.ts](../src/shared/types.ts), `getExtensionForFormat` in [src/shared/utilities.ts](../src/shared/utilities.ts), and the `<select>` dropdowns in `popup.html`, `preview.html`, and `settings.html`.
4. Add verification assertions in [tests/exporters/exporters.test.ts](../tests/exporters/exporters.test.ts).
