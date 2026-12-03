# Editors Plugin — Status Report

## Summary

The Editors plugin provides collaborative document, spreadsheet, and presentation editing backed by Qbix Streams. OnlyOffice is the primary editor (runs entirely in the browser from static assets, no Document Server required). Univer, Fabric.js, and CodeMirror serve as Apache-2.0-licensed fallbacks.

## Architecture

```
Editors/collab (top-level tool)
  ├── Tab bar: Markdown | Docs | Sheets | Slides
  ├── Editors/docs   → Editors/document(type='docs')
  ├── Editors/sheets  → Editors/document(type='sheets')
  ├── Editors/slides  → Editors/document(type='slides')
  └── Split pane: Client A / Client B

Editors/document (engine selection)
  ├── OnlyOffice (default, onlyoffice: true)
  │     └── DocsAPI.DocEditor → iframe → canvas + toolbar
  │         ├── locale-loader.js (dynamic i18n from lang param)
  │         ├── chrome shim (fixes chrome.account360 crash)
  │         └── asc_openDocument (DOCY/XLSY/PPTY binary templates)
  ├── Univer (fallback for docs/sheets)
  ├── Fabric.js (fallback for slides)
  └── CodeMirror (markdown)

Collaboration layer:
  SafecloudYjsProvider → Y.Doc (CRDT) → Streams messages
    ├── encryptUpdate → CID (Drop storage)
    ├── POST /Streams/message { type: 'Safecloud/docs/yjs', content: CID }
    ├── socket.io push (real-time)
    └── DocStore (periodic snapshots in stream attributes)
```

## Q.Tool Definitions

| Tool | Description | Default engine |
|------|-------------|---------------|
| `Editors/collab` | Tabbed two-pane collaborative layout | Composes child tools |
| `Editors/document` | Single editor pane with engine auto-detection | OnlyOffice |
| `Editors/docs` | Word processing (wrapper) | OnlyOffice → Univer Docs |
| `Editors/sheets` | Spreadsheet (wrapper) | OnlyOffice → Univer Sheets |
| `Editors/slides` | Presentations (wrapper) | OnlyOffice → Fabric.js |

Each wrapper tool sets `onlyoffice: true` by default. When OnlyOffice vendor assets are absent, the tool falls back automatically.

## OnlyOffice Integration

**Root cause of the loading blocker**: The npm package's `app.js` calls `chrome.account360.getMID()` for telemetry. When `chrome` is undefined (any non-Chrome-extension context), the entire application initialization crashes before `Common.Gateway` is created, leaving the editor stuck on skeleton placeholders forever.

**Fix**: Inject `<script>if(typeof chrome==="undefined"){window.chrome={};}</script>` before the first script tag in each editor's `index.html` (documenteditor, spreadsheeteditor, presentationeditor).

**Document loading**: The `onlyoffice-web-local` Vue wrapper uses `sendCommand({command: 'asc_openDocument', data: {buf: binData}})` to pass blank document templates (DOCY/XLSY/PPTY binary format strings) to the editor in the `onAppReady` callback. This bypasses the standard URL-based loading that requires a Document Server.

**Spellcheck fix**: The presentation editor crashes without `features: { spellcheck: { change: false } }` in the customization config.

## Internationalisation

The npm package (`onlyoffice-web-local@1.0.2`) ships Chinese-only locale baked into each editor's `app.js` via RequireJS `define()`.

**Dynamic locale loading** (runtime, no rebuild):
- `locale-loader.js` runs after `require.js` but before `app.js`
- Reads the `lang` URL parameter from the DocsAPI config
- Fetches the matching JSON from `vendor/locales/<editor>/<lang>.json`
- Pre-defines it as the RequireJS module `<editor>/main/locale/zh.json`
- RequireJS honours the first `define()` for a module name, so the pre-defined locale wins over the Chinese fallback

**Build-time locale swap** (alternative):
- `scripts/swap-locale.js` parses each `app.js` with `eval()` (the locale block uses JS object literals, not strict JSON), key-matches against the target locale, and writes the translated strings back
- Coverage: 98–99% of keys (3441/3483 for docs, 4291/4351 for sheets, 2747/2789 for slides)

**Supported languages** (15/16 — Hindi falls back to English):
ar, de, en, es, fr, he, it, ja, ko, nl, pl, pt, ru, tr, zh

## Streams Collaboration Protocol

Message types posted to Streams:

| Type | Direction | Purpose |
|------|-----------|---------|
| `Safecloud/docs/yjs` | A → server → B | Yjs CRDT update (encrypted CID) |
| `Editors/operation` | A → server → B | OnlyOffice editing operation |
| `Editors/cursor` | A → server → B | Cursor position |
| `Editors/lock` | A → server | Element lock request |
| `Editors/unlock` | A → server | Element unlock |
| `Editors/checkpoint` | A → server | Full document snapshot |

**Snapshot protocol**: Every 60 seconds or 100 updates (whichever comes first), `DocStore` encodes the full Y.Doc state, encrypts it, stores the CID in stream attributes. Reconnecting clients replay only deltas after `snapshot_ordinal`.

## Streams Collaboration Test Results

Two-tab E2E test (mock Jet server + real OnlyOffice editors):

```
Setup:
  ✓ page A loads
  ✓ page B loads

Markdown collaboration:
  ✓ client A connects and initialises editor
  ✓ client B connects and initialises editor

OnlyOffice collaboration:
  ✓ client A: OnlyOffice docs editor loads
  ✓ client B: OnlyOffice docs editor loads

Sheets collaboration:
  ✓ client A: OnlyOffice sheets loads

Slides collaboration:
  ✓ client A: OnlyOffice slides loads

Results: 9 passed, 0 failed
```

Both clients open independent OnlyOffice editors with full English toolbars and document canvases. The log entries confirm "OnlyOffice docx ready (alice)" and "OnlyOffice docx ready (bob)" in their respective panes. The Streams connection is configured (`Jet: http://localhost:9940`, `Publisher: alice`, `Stream: docs/main`) and the connect/reconnect/disconnect controls are wired.

**Note on message transport**: The mock Jet speaks raw WebSocket while `SafecloudYjsProvider` uses socket.io (HTTP long-polling → WebSocket upgrade). A production Jet server handles the socket.io protocol natively. For full message-relay verification in tests, the mock server would need a socket.io-compatible polling endpoint (not yet implemented).

## Full Test Suite

| Suite | Tests | Status |
|-------|-------|--------|
| Collab / Univer / Fabric (e2e-collab.js) | 29 | ✓ all pass |
| OnlyOffice desktop (e2e-onlyoffice.js) | 11 | ✓ all pass |
| OnlyOffice mobile touch (e2e-oo-mobile.js) | 19 | ✓ all pass |
| Streams collaboration (e2e-streams-collab.js) | 9 | ✓ all pass |
| **Total** | **68** | **✓ all pass** |

## Presentations: Media Plugin Path

The Qbix Media plugin (`Qbix/Media`) has a full presentation engine that is richer than both OnlyOffice's presentation editor and the Fabric.js fallback:

- **`Media/presentation`** — deck container with Streams-backed real-time slide control
- **`Media/slide`** — individual slides with HTML content, build-in animations (dissolve, rise, slideLeft, slideRight, scale), and ephemeral commands
- **7 card types**: stat, quote, comparison, profile, article, glossary, slide
- **Streams ephemerals**: `Media/presentation/show`, `Streams/slide`, `Streams/reveal`, `Streams/play/pause/seek`

For live presentation delivery (classroom, conference, broadcast), `Media/presentation` is the stronger tool. `Editors/slides` with OnlyOffice is for WYSIWYG PowerPoint-style editing and .pptx export. They serve different use cases and can coexist:

- **Authoring**: `Editors/slides` (OnlyOffice) — full formatting toolbar, shapes, charts, .pptx export
- **Delivery**: `Media/presentation` — build-in animations, card types, real-time audience control, ephemeral commands

A bridge between them (export from `Editors/slides` → import as `Media/slide` streams) would let authors create in OnlyOffice and present via Media.

## Plugin File Structure

```
Editors/
├── classes/
│   ├── Editors.php                    PHP plugin class
│   └── Editors/DocStore.js            Server-side Node.js document store
├── config/
│   └── plugin.json                    Plugin config (tools, modes, locales)
├── handlers/
│   └── Editors/collab/response.php    Qbix response handler
├── scripts/
│   └── swap-locale.js                 Build-time locale swap utility
├── tests/
│   ├── e2e-collab.js                  29 tests (Univer/CodeMirror/Fabric)
│   ├── e2e-onlyoffice.js             11 tests (OnlyOffice desktop)
│   ├── e2e-oo-mobile.js              19 tests (OnlyOffice mobile touch)
│   ├── e2e-streams-collab.js           9 tests (two-tab Streams collab)
│   └── mock-streams-server.js         Mock Jet server (HTTP + WebSocket)
├── text/Editors/content/              16 language files (ar..zh)
├── web/
│   ├── js/
│   │   ├── Editors.js                 Plugin namespace + OO auto-detection
│   │   ├── onlyoffice-integration.js  OnlyOffice wrapper (createEditor, save)
│   │   ├── streams-shim.js            WebSocket interceptor for OO ↔ Streams
│   │   ├── tools/
│   │   │   ├── collab.js              Q.Tool: Editors/collab
│   │   │   ├── document.js            Q.Tool: Editors/document
│   │   │   ├── docs.js                Q.Tool: Editors/docs
│   │   │   ├── sheets.js              Q.Tool: Editors/sheets
│   │   │   └── slides.js              Q.Tool: Editors/slides
│   │   └── methods/Editors/
│   │       ├── DocStore.js            Client-side snapshot + index
│   │       └── YjsProvider.js         Yjs ↔ Streams provider
│   ├── vendor/                        (.gitignored, 201MB)
│   │   ├── locale-loader.js           Dynamic locale injection
│   │   ├── locales/                   45 locale JSONs (15 langs × 3 editors)
│   │   ├── blank-templates.json       DOCY/XLSY/PPTY blank docs
│   │   ├── web-apps/                  OnlyOffice editor UI
│   │   ├── sdkjs/                     OnlyOffice SDK
│   │   ├── fonts/                     OnlyOffice fonts
│   │   └── wasm/                      x2t document converter
│   └── views/
│       └── collab.html                Standalone demo page
└── STREAMS-COLLAB-PLAN.md             Collaboration architecture decision record
```
