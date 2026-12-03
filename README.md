# Editors — Qbix Platform Plugin

Collaborative document, spreadsheet, and presentation editing for the Qbix Platform. Supports docs, sheets, slides, and markdown with real-time collaboration via Qbix Streams and optional Safecloud encryption.

## Architecture

All editor engines run inside **sandboxed iframes** via postMessage. No untrusted editor code touches the host page's DOM, cookies, or JS context.

```
Host page (Qbix)
  │
  ├── Q.Editors.Sandbox (web/js/sandbox/host.js)
  │     Creates iframe, manages postMessage protocol,
  │     monitors resize, provides Promise-based API
  │
  └── <iframe sandbox="allow-scripts">
        web/sandbox/bridge.html
          Loads editor scripts, initializes engine,
          communicates exclusively via postMessage
```

**Engines** (auto-detected, best available):

| Engine | Formats | License | When used |
|---|---|---|---|
| OnlyOffice | docx, xlsx, pptx, all Office formats | MIT (onlyoffice-web-local) | Vendor assets present in `web/vendor/` |
| Univer | docs, sheets | Apache-2.0 | Fallback for docs/sheets |
| Fabric.js | slides (canvas) | MIT | Fallback for slides |
| CodeMirror | markdown | MIT | Markdown mode |

## Installation

**As a Qbix plugin:**

1. Copy or symlink this directory as `plugins/Editors` in your Qbix app.
2. Register in `config/app.json`:

```json
{ "Q": { "pluginInfo": { "Editors": { "version": "1.1.0" } } } }
```

3. For OnlyOffice support, run the vendor setup:

```bash
cd plugins/Editors
./scripts/setup-vendor.sh 9.4.0
```

This pulls the OnlyOffice Docker image and extracts ~200MB of static assets into `web/vendor/`. Without this step, the plugin falls back to Univer/Fabric.js/CodeMirror.

**With Safecloud standalone:**

The Editors plugin can serve from the Safecloud standalone binary. Add the editor sandbox port to `local/app.json`:

```json
{ "Editors": { "sandbox": { "port": 9443 } } }
```

The binary starts a second HTTP listener on that port, serving editor assets from a separate origin for OnlyOffice XHR compatibility.

## Configuration

All config in `config/plugin.json`, overridable in `local/app.json`:

```json
{
  "Editors": {
    "modes": { "docs": true, "sheets": true, "markdown": true, "slides": true },
    "sandbox": {
      "origin": null,
      "resizeInterval": 200
    },
    "onlyoffice": {
      "vendorPath": "{{Editors}}/vendor/",
      "locales": ["ar","de","en","es","fr","he","it","ja","ko","nl","pl","pt","ru","tr","zh"]
    }
  }
}
```

**Sandbox options:**

- `origin: null` — opaque origin (default). The iframe gets `sandbox="allow-scripts"` without `allow-same-origin`. Works for CodeMirror, Univer, and Fabric.js. OnlyOffice's internal XHR may fail.
- `origin: "https://editors.example.com:9443"` — separate origin. The iframe loads from that origin with `sandbox="allow-scripts allow-same-origin"`. OnlyOffice works fully.
- `resizeInterval: 200` — milliseconds between auto-grow height checks (CodeMirror).

Tool-level overrides follow the `Q.extend(serverConfig, instanceOptions)` pattern:

```js
$('#my-editor').tool('Editors/document', {
    type: 'docs',
    sandbox: { origin: 'https://editors.local:9443' }
}).activate();
```

## Q.Tool definitions

| Tool | Description |
|---|---|
| `Editors/document` | Single editor pane with engine auto-detection and sandbox |
| `Editors/docs` | Word processing (wrapper around Editors/document with type='docs') |
| `Editors/sheets` | Spreadsheet (wrapper, type='sheets') |
| `Editors/slides` | Presentations (wrapper, type='slides') |
| `Editors/collab` | Tabbed two-pane collaborative layout |

## API (Editors/document tool)

```js
var tool = Q.Tool.from($('#editor'), 'Editors/document');

// Import a file
tool.importFile(file, { publisherId: '...', streamName: '...' });

// Export
tool.exportAs('pdf').then(function(result) {
    // result.buffer (ArrayBuffer), result.fileName, result.fileType
});

// Save to Streams
tool.saveToStream({ format: 'docx' });

// Get the sandbox handle
var sandbox = tool.editor();
sandbox.save('pptx');
sandbox.getContent();     // text editors
sandbox.setContent('...');
sandbox.focus();
sandbox.destroy();

// Listen for events
sandbox.on('modified', function(msg) { /* msg.dirty */ });
```

## OnlyOffice integration

The plugin uses `onlyoffice-web-local` — a client-side-only fork that runs entirely in the browser from static assets. No Document Server required.

**Loading chain:** `Editors.js` checks vendor availability via HEAD request → `bridge.html` loads `onlyoffice-integration.js` inside the sandbox → `OnlyOfficeIntegration.createEditor()` loads `DocsAPI` from `vendor/web-apps/` → editor renders in an iframe-within-iframe on canvas.

**Locale handling:** The npm package ships Chinese-only locale. Two strategies:

- **Runtime** (default): `locale-loader.js` pre-defines the RequireJS module before `app.js` runs, overriding the baked-in Chinese with the requested language.
- **Build-time**: `scripts/swap-locale.js` replaces locale strings directly in `app.js` (98-99% coverage).

15 languages supported: ar, de, en, es, fr, he, it, ja, ko, nl, pl, pt, ru, tr, zh.

## File import/export

**Import** (via OnlyOffice x2t-wasm, runs inside the sandbox):
docx, doc, odt, rtf, txt, html, epub, fb2, xlsx, xls, ods, csv, pptx, ppt, odp, ppsx, pdf, djvu, xps.

**Export** (via OnlyOffice or pptxgenjs fallback):
- Docs: docx, odt, rtf, txt, html, epub, pdf
- Sheets: xlsx, ods, csv, pdf
- Slides: pptx, odp, pdf

## Safecloud integration (optional)

When Safecloud is available, the `classes/Editors/Safecloud/` layer adds:

- **SafecloudCrypto** — encrypt/decrypt hooks for the Yjs provider
- **SafecloudSave** — save-through-CDC pipeline (auto-save → content-defined chunking → encrypted storage on Drops)
- **VersionBridge** — links DocStore Yjs snapshots to Safecloud manifest versions
- **SafecloudAwareness** — encrypted cursor/presence sync
- **AccessGate** — maps Streams readLevel/writeLevel to editor capabilities
- **ArchiveAdapter** — opens files from Safecloud archives in the editor
- **OfflineQueue** — buffers Yjs updates while offline, flushes on reconnect

Without Safecloud, documents save to Streams attributes (unencrypted, on the Qbix server's database). Collaboration still works via Yjs + Streams.

## Collaboration protocol

Real-time collaboration uses Yjs CRDTs synced through Qbix Streams:

1. Local edit → Yjs update → `SafecloudYjsProvider` → encrypt (if Safecloud) → `stream.post()` as `Safecloud/docs/yjs` message
2. Remote update arrives via socket.io → decrypt → apply to local Y.Doc → editor re-renders
3. Snapshots every 60 seconds or 100 updates (whichever comes first) via DocStore

The collaboration layer runs entirely on the **host page** (trusted code), never inside the editor sandbox. Crypto keys and stream credentials stay out of the untrusted editor context.

## Security

The sandbox prevents untrusted editor code (OnlyOffice, Univer, Fabric.js) from accessing:
- Host page DOM, cookies, localStorage
- Qbix session tokens and crypto keys
- The parent page's JavaScript context
- Network resources (with opaque origin, XHR/fetch sends `Origin: null`)

The iframe has `allow="clipboard-read; clipboard-write"` so copy/paste works normally.

## Testing

```bash
# Unit tests (Safecloud integration)
node tests/safecloud/test-onlyoffice.js
node tests/safecloud/test-format-converter.js
node tests/safecloud/test-access-gate.js
# ... (11 test files, 746 assertions)

# E2E tests (Playwright)
node tests/e2e-collab.js          # 29 tests
node tests/e2e-onlyoffice.js      # 11 tests
node tests/e2e-oo-mobile.js       # 19 tests
node tests/e2e-streams-collab.js  #  9 tests
```

## File structure

```
Editors/
├── config/plugin.json              Plugin config
├── classes/
│   ├── Editors.php                 PHP plugin class
│   ├── Editors/DocStore.js         Server-side document store
│   └── Editors/Safecloud/          Safecloud integration (7 files)
├── web/
│   ├── sandbox/bridge.html         Sandboxed iframe page
│   ├── js/
│   │   ├── Editors.js              Plugin namespace + OO detection
│   │   ├── sandbox/host.js         Q.Editors.Sandbox class
│   │   ├── onlyoffice-integration.js  OO wrapper (loaded inside bridge)
│   │   ├── streams-shim.js         WebSocket→Streams interceptor
│   │   ├── tools/                  Q.Tool definitions (6 files)
│   │   ├── methods/Editors/        DocStore, YjsProvider (client-side)
│   │   └── lib/                    Bundled libraries (CodeMirror, Univer, pptxgenjs, etc.)
│   ├── vendor/                     OnlyOffice assets (.gitignored, ~200MB)
│   │   ├── locale-loader.js        Runtime i18n injection
│   │   ├── locales/                45 locale JSONs (15 langs × 3 editors)
│   │   └── blank-templates.json    Blank document templates
│   ├── css/                        Stylesheets
│   └── views/                      HTML views
├── scripts/
│   ├── setup-vendor.sh             OnlyOffice asset extraction from Docker
│   └── swap-locale.js              Build-time locale replacement
├── text/Editors/content/           16 language files (ar..zh)
└── tests/                          E2E and unit tests
```
