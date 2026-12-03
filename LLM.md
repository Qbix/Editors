# Editors — LLM Context Primer

Compact reference for LLM sessions working on the Editors plugin. For the full architecture, see README.md.

## What it is

Qbix Platform plugin for collaborative document, spreadsheet, and presentation editing. Four editor engines (OnlyOffice, Univer, Fabric.js, CodeMirror) run inside sandboxed iframes. The host page communicates with editors exclusively via postMessage. Optional Safecloud integration adds E2E encryption and encrypted storage.

## Dependencies

**Required:** Q (Qbix core), Users, Streams.

**Optional:** Safecloud (adds encryption, CDC save, encrypted awareness, archive adapter).

**Runtime (browser-side):** No external CDN dependencies. All libraries bundled in `web/js/lib/`. OnlyOffice vendor assets (~200MB) extracted separately via `scripts/setup-vendor.sh`.

## Key files

| File | What it does |
|---|---|
| `web/sandbox/bridge.html` | Sandboxed iframe page. Zero Qbix dependency. Loads editors, handles postMessage. |
| `web/js/sandbox/host.js` | `Q.Editors.Sandbox` class. Creates iframe, manages protocol, monitors resize. |
| `web/js/tools/document.js` | `Editors/document` Q.Tool. Detects engine, creates sandbox, exposes API. |
| `web/js/Editors.js` | Plugin namespace. Detects OnlyOffice vendor availability via HEAD request. |
| `web/js/onlyoffice-integration.js` | OnlyOffice wrapper. Loaded INSIDE the bridge, never on host page. |
| `web/js/tools/fileToolbar.js` | Import/export toolbar. Calls document tool's `importFile`/`exportAs`. |
| `web/js/tools/collab.js` | Tabbed two-pane collaborative layout. |
| `web/js/methods/Editors/DocStore.js` | Client-side snapshot + index for Yjs documents. |
| `web/js/methods/Editors/YjsProvider.js` | Yjs CRDT ↔ Streams message relay. |
| `classes/Editors/Safecloud/*.js` | 7 files: encryption, CDC save, versioning, awareness, access gate, offline queue, archive adapter. |
| `config/plugin.json` | Default config. Host-side JS: Editors.js + sandbox/host.js. Tools: 6 files. |
| `scripts/setup-vendor.sh` | Extracts OnlyOffice assets from Docker image into `web/vendor/`. |

## Sandbox architecture

```
Host page                          Sandboxed iframe
─────────                          ─────────────────
Q.Editors.Sandbox                  bridge.html
  │                                  │
  ├─ init(engine, config) ──────►  loadAll(scripts, styles)
  │                                  initCodeMirror / initOnlyOffice / ...
  │                           ◄──  { evt: 'ready' }
  │
  ├─ save(format)  ─────────────►  editor.save(format)
  │                           ◄──  { evt: 'saved', buffer: ArrayBuffer }
  │
  ├─ importFile(buf, name) ─────►  editor.importFile(buf, name)
  │                           ◄──  { evt: 'imported', type: 'word'|'cell'|'slide' }
  │
  ├─ containerResize(w, h) ─────►  root.style.width/height = ...
  │                           ◄──  { evt: 'contentResize', height } (auto-grow)
  │
  └─ destroy() ─────────────────►  editor.destroy()
```

**Two sandbox modes:**
- `origin: null` (default) — opaque origin, `sandbox="allow-scripts"`. CodeMirror/Univer/Fabric work. OnlyOffice internal XHR may fail.
- `origin: "https://host:port"` — separate origin, `sandbox="allow-scripts allow-same-origin"`. OnlyOffice works fully.

## Engine detection order

```
type === 'markdown'  →  codemirror
OnlyOffice available →  onlyoffice
type === 'slides'    →  fabric
default              →  univer
```

OnlyOffice availability is checked via HEAD request to `vendor/web-apps/apps/api/documents/api.js` during plugin init. No untrusted code is loaded on the host page for this check.

## Config paths

```
Editors.modes.docs           true/false — enable docs mode
Editors.modes.sheets         true/false — enable sheets mode
Editors.modes.slides         true/false — enable slides mode
Editors.modes.markdown       true/false — enable markdown mode
Editors.sandbox.origin       null (opaque) or URL string
Editors.sandbox.resizeInterval  ms between auto-grow checks (default 200)
Editors.onlyoffice.vendorPath   path to vendor assets
Editors.onlyoffice.locales     array of supported locale codes
```

Tool-level overrides: `options.sandbox` merges over server config via `Q.extend`.

## postMessage protocol

**Host → Bridge:**

| cmd | Fields | Purpose |
|---|---|---|
| `init` | engine, scripts[], styles[], config, autoGrow, resizeInterval, size | Load editor |
| `containerResize` | width, height | Parent container changed size |
| `save` | format, requestId | Export document |
| `import` | buffer (Transferable), fileName, requestId | Import file |
| `getContent` | requestId | Read text (CodeMirror) |
| `setContent` | content | Write text (CodeMirror) |
| `focus` | — | Focus editor |
| `destroy` | — | Tear down |

**Bridge → Host:**

| evt | Fields | Purpose |
|---|---|---|
| `bridge-ready` | — | Bridge page loaded, waiting for init |
| `ready` | engine | Editor initialized |
| `modified` | dirty | Document dirty state changed |
| `contentResize` | height | Auto-grow: editor height changed |
| `saved` | buffer (Transferable), fileName, fileType, requestId | Export result |
| `imported` | type, requestId | Import complete |
| `content` | content, requestId | Text content response |
| `error` | message | Something went wrong |

ArrayBuffers are transferred (zero-copy) via the Transferable mechanism.

## OnlyOffice specifics

The npm package `onlyoffice-web-local` is a Chinese fork of the client-side OnlyOffice editor. It ships with Chinese-only locale baked into `app.js`.

**Loading inside bridge:** `OnlyOfficeIntegration.createEditor(root, config)` injects a `<script>` tag for `vendor/web-apps/apps/api/documents/api.js`. The API creates a nested iframe with the editor UI rendering on canvas.

**Document handoff:** Documents are loaded via `sendCommand({command: 'asc_openDocument', data: {buf: binData}})` — no Document Server HTTP callbacks.

**Save interception:** `_hookSave()` replaces `AscCommon.DownloadFileFromBytes` inside the editor iframe to capture file bytes via `window.postMessage` instead of triggering a browser download.

**Format conversion:** `x2t.wasm` (~62MB) runs inside the bridge for client-side import/export. No server-side converter needed.

## Collaboration layer (Phase 2)

Collaboration runs on the HOST page, never inside the sandbox:

1. `SafecloudYjsProvider` creates a Y.Doc and connects to a Streams stream
2. Local Yjs updates → encrypt (if Safecloud) → `stream.post()` → server → other clients
3. Remote updates arrive via socket.io → decrypt → apply to Y.Doc
4. Editing operations relay between the sandbox and Y.Doc via postMessage (not yet wired — Phase 2)

Crypto keys and stream credentials never enter the sandbox.

## Common mistakes

- Do not load `onlyoffice-integration.js` on the host page. It runs only inside the bridge.
- Do not use `localStorage` for editor state. Use the server-side store API when available.
- The bridge page has zero Qbix dependency. Do not add Q.js references to it.
- `sandbox="allow-same-origin"` only when using a genuinely separate origin. With the same origin, it defeats the sandbox.
- OnlyOffice's `app.js` crashes without `window.chrome = {}` shim (the npm package calls `chrome.account360.getMID()` for telemetry).
- The spellcheck crash in the presentation editor is avoided by `features: { spellcheck: { change: false } }` in the customization config.

## Testing

```bash
node tests/e2e-collab.js          # 29 tests (Univer/CodeMirror/Fabric)
node tests/e2e-onlyoffice.js      # 11 tests (OnlyOffice desktop)
node tests/e2e-oo-mobile.js       # 19 tests (OnlyOffice mobile touch)
node tests/e2e-streams-collab.js  #  9 tests (two-tab Streams collab)
# Safecloud integration:
node tests/safecloud/test-*.js    # 11 files, 746 assertions
```
