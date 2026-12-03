# Editors Plugin: Streams-Based Collaboration via sdkjs Fork

Replacing OnlyOffice Document Server with a forked sdkjs that uses Qbix Streams natively.

## Decision record

**Approaches evaluated:**

| Approach | Verdict |
|---|---|
| Document Server per container | 200MB+ RAM, 20-connection limit (CE), separate process management |
| External WebSocket shim | Impractical — undocumented protocol, CryptPad tried and had to fork instead |
| `pcntl_fork` to share Document Server memory | gVisor blocks cross-container forking; ZFS dedup helps disk but not RAM |
| Fork sdkjs with Streams | ✅ **Chosen.** CryptPad proved it works in production. Zero extra processes. |

**Why the fork wins:** No Document Server process (0 extra RAM), no 20-connection limit, native Streams integration for operations/cursors/presence/storage, single codebase.

## How CryptPad did it (reference implementation)

CryptPad maintains a fork of `ONLYOFFICE/sdkjs` and `ONLYOFFICE/web-apps`:
- **Repo:** [github.com/cryptpad/onlyoffice-editor](https://github.com/cryptpad/onlyoffice-editor) (monorepo with sdkjs + web-apps as subtrees)
- **Current tag:** `cp7.3.3.60` (tracks OnlyOffice v7.3.3)
- **Upstream sync:** `git subtree pull` from ONLYOFFICE repos at tagged releases

### CryptPad's architecture

CryptPad uses a **checkpoint + patches** model, NOT the Document Server's OT:

```
┌─────────────────┐     postMessage      ┌───────────────────┐    Netflux     ┌──────────┐
│  OnlyOffice     │◄───────────────────►│  CryptPad         │◄─────────────►│ CryptPad │
│  sdkjs (iframe) │  (intercepted WS)   │  outer frame      │  (encrypted) │ Server   │
└─────────────────┘                     │  inner.js/main.js │              └──────────┘
                                        └───────────────────┘
```

**Key files in CryptPad:**
- `www/common/onlyoffice/main.js` — outer frame (network, storage)
- `www/common/onlyoffice/inner.js` — inner frame (editor lifecycle, postMessage bridge)
- `www/common/onlyoffice/history.js` — version history UI
- sdkjs + web-apps subtrees — modified OnlyOffice client code

**How it works:**
1. sdkjs opens a WebSocket to what it thinks is the Document Server
2. CryptPad intercepts the WebSocket creation and returns a mock object
3. Editing operations from sdkjs are captured, encrypted, and sent as Netflux messages
4. Incoming Netflux messages are decrypted and fed to sdkjs via the mock WebSocket's `onmessage`
5. **Two channels:** an `rtChannel` for real-time patches and an `ooChannel` for OO-specific messages
6. **Checkpoints:** periodic full-document snapshots (every 100 patches, forced at 10,000)
7. **Element locks:** cell/paragraph locks tracked in shared state, cleared on disconnect
8. **User ID mapping:** Netflux IDs → integer OnlyOffice user IDs in a shared `content.ids` map

### What CryptPad does NOT use from Document Server

- OT conflict resolution (sdkjs handles this client-side)
- Callback handler for saves
- Document conversion service (they use x2t-wasm instead)
- Session management (Netflux handles join/leave)
- Autosave logic (CryptPad handles its own)

## Streams fork architecture

### How Streams replaces CryptPad's Netflux

| CryptPad component | Streams equivalent |
|---|---|
| Netflux channel | Streams stream (`Editors/doc/{documentId}`) |
| Netflux messages | Streams messages (typed, ordered, with ordinals) |
| ChainPad patches | Not used — we use sdkjs's native OT like CryptPad does |
| `content.ids` user mapping | Streams participants (each has a unique ID) |
| Checkpoint blobs | Streams file attachments or Drop CIDs |
| `saveLock` | Streams message type `Editors/checkpoint-lock` |
| Element locks | Streams message type `Editors/lock` |
| History | Streams message log (ordinals provide ordering) |

### Message flow

```
┌─────────────────┐     postMessage      ┌───────────────────┐   Streams    ┌──────────┐
│  OnlyOffice     │◄───────────────────►│  Editors plugin   │◄────────────►│  Qbix    │
│  sdkjs (iframe) │  (mock WebSocket)   │  streams-shim.js  │  messages   │ Streams  │
└─────────────────┘                     └───────────────────┘             └──────────┘
```

**streams-shim.js** replaces CryptPad's inner.js/main.js with the Qbix Streams equivalent:

1. **Intercept WebSocket.** When sdkjs calls `new WebSocket(docServerUrl)`, the shim returns a mock object.
2. **Mock speaks the Document Server protocol.** It handles `auth`, `isSaveLock`, `getLock`, `getMessages`, `saveChanges` etc.
3. **Operations → Streams messages.** Each editing operation becomes a `Editors/operation` message on the document's stream.
4. **Streams messages → Operations.** Incoming messages are fed to sdkjs via the mock WebSocket.
5. **Ordinals provide ordering.** Streams messages have server-assigned ordinals, replacing the Document Server's sequence numbering.

### Message types

```
Editors/operation     — editing change (base64-encoded OT operation)
Editors/cursor        — cursor position + selection range
Editors/lock          — element lock (cell range or paragraph)
Editors/unlock        — element unlock
Editors/checkpoint    — full document snapshot (references file attachment)
Editors/checkpoint-lock — prevents concurrent checkpoint creation
Editors/join          — user joined editing session
Editors/leave         — user left editing session
```

### Document lifecycle

```
Open document:
  1. Q.Streams.Stream.join("Editors/doc/{id}")  // subscribe
  2. Load latest checkpoint from stream attachments
  3. Replay patches since checkpoint (messages with ordinal > checkpoint ordinal)
  4. Initialize sdkjs with reconstructed document state
  5. Post Editors/join message

Edit:
  1. sdkjs sends operation to mock WebSocket
  2. Shim posts Editors/operation message to stream
  3. Streams server assigns ordinal, broadcasts to other participants
  4. Other clients receive message, feed to sdkjs via mock WebSocket
  5. sdkjs applies OT transform

Save:
  1. After N patches (configurable, default 100), create checkpoint
  2. Post Editors/checkpoint-lock to prevent concurrent checkpoints
  3. Serialize full document state
  4. Attach as file to stream (or encrypt and store in Drop)
  5. Post Editors/checkpoint message with attachment reference

Close:
  1. Post Editors/leave message
  2. Q.Streams.Stream.leave("Editors/doc/{id}")
  3. Last editor leaving triggers final checkpoint
```

### Conflict resolution

sdkjs's OT engine runs entirely client-side. The Document Server's role in conflict resolution is **ordering** — it assigns sequence numbers so all clients apply operations in the same order. Streams provides this directly:

- Streams messages have server-assigned ordinals (monotonically increasing)
- All clients subscribe to the same stream
- Operations arrive in ordinal order
- sdkjs's built-in OT transform handles concurrent edits

This is the same insight CryptPad had: **the Document Server is primarily a relay with ordering, not a custom OT engine.**

### File storage

**Without encryption (Qbix mode):**
- Document checkpoints attached as stream files
- Autosave writes new attachment periodically
- Version history via stream message log

**With encryption (Safecloud mode):**
- Document checkpoints encrypted and stored in Drops
- Drop CID stored as stream attribute
- Only participants with the encryption key can read
- Key exchange via OCP delegation chain

### Conversion (import/export)

CryptPad uses `x2t-wasm` — a WebAssembly build of OnlyOffice's file converter — to convert between DOCX/XLSX/PPTX and OnlyOffice's internal binary format, entirely in the browser.

We use the same approach:
- x2t-wasm ships with the sdkjs fork's vendor assets
- Import: upload DOCX → x2t converts to internal format → open in editor
- Export: serialize editor state → x2t converts to DOCX → download

No server-side conversion service needed.

## The fork itself

### What we fork

| Repo | Upstream | What we change |
|---|---|---|
| `sdkjs` | `ONLYOFFICE/sdkjs` | Transport layer: replace Document Server WebSocket with Streams shim |
| `web-apps` | `ONLYOFFICE/web-apps` | Minor: branding, any UI hooks for Streams-specific features |

### What we DON'T change

- The OT engine (conflict resolution is client-side, works as-is)
- The editor UI (toolbar, canvas, rendering)
- The document model (cell/paragraph/slide internal representation)
- The formula engine
- The rendering engine

### Maintaining the fork

Following CryptPad's proven process:

1. Fork at a specific OnlyOffice tag (e.g., `v8.2.0`)
2. Make our transport modifications on a `streams/v8.2` branch
3. When OnlyOffice releases a new version:
   - `git subtree pull` from upstream
   - Rebase our branch onto the new tag
   - Transport layer changes are localized, so conflicts are rare
4. CryptPad has maintained their fork since ~2018, rebasing onto new OnlyOffice releases regularly. The maintenance burden is proven manageable.

### Integration structure

```
Editors/
├── web/
│   ├── views/
│   │   └── collab.html          — main editor UI (tab switching, pane layout)
│   ├── js/
│   │   ├── streams-shim.js      — NEW: Streams ↔ sdkjs WebSocket bridge
│   │   ├── onlyoffice-integration.js — existing: local editing (Phase 1)
│   │   └── ...
│   └── vendor/                  — OnlyOffice assets (from fork build, .gitignored)
│       ├── sdkjs/               — built JS from our fork
│       ├── web-apps/            — editor UI from our fork
│       ├── fonts/               — bundled fonts
│       └── x2t/                 — x2t-wasm converter
├── scripts/
│   ├── setup-vendor.sh          — existing: extract assets from Docker (fallback)
│   └── build-fork.sh            — NEW: build sdkjs + web-apps from our fork
└── text/
    └── Editors/content/         — i18n strings (15 languages)
```

## Fallback modes

The Editors plugin works in three tiers:

### Tier 1: Forked sdkjs + Streams (full deployment)
- Full OnlyOffice editor UI (Google-Docs-level toolbar)
- Real-time collaboration via Streams
- Encrypted via Drops (Safecloud mode)
- Import/export DOCX/XLSX/PPTX via x2t-wasm
- **Requires:** ~700MB vendor assets from fork build

### Tier 2: Univer + Yjs (lightweight)
- Univer for docs/sheets (compact ribbon: Start/Insert/View)
- Fabric.js for slides (canvas with shape tools)
- CodeMirror for markdown
- Yjs CRDTs synced via Streams messages
- **Requires:** ~12MB (Univer bundle + Fabric.js)

### Tier 3: Univer + Yjs offline (no server)
- Same as Tier 2 but no Streams
- Local-only editing, Yjs state in memory
- **Requires:** Same ~12MB

Auto-detection: if `vendor/web-apps/` exists, use Tier 1. Otherwise, fall back to Tier 2/3.

## AGPL analysis

### The fork is AGPL — that's fine

sdkjs is AGPL-3.0. Our fork is AGPL-3.0. We publish the fork (required by AGPL, and consistent with our approach).

### Streams is already AGPL

Streams is AGPL and dual-licensed. The Editors plugin uses Streams for collaboration. The Editors plugin is AGPL anyway — the fork adds no new obligation.

### Other Qbix plugins are NOT infected

AGPL spreads through code linkage, not installation on the same system:

| Boundary | Why it blocks AGPL propagation |
|---|---|
| **sdkjs runs in an iframe** | Separate browsing context. Host page doesn't share code. |
| **Plugins are separate codebases** | `Q.require('Editors')` is dynamic loading at runtime — mere aggregation. Each plugin is its own directory with its own files. |
| **PHP communicates over HTTP** | Network boundary. PHP backend is not a derivative of client-side JS. |
| **Other plugins don't link against sdkjs** | Safebox, Communities, Places, Teaching, etc. — they may detect Editors' presence but don't incorporate its code. |

**Result:** Safebox plugin (proprietary) ✅ not infected. Communities plugin ✅ not infected. Only the Editors plugin is AGPL.

## Implementation phases

### Phase 1: Local editing (DONE)
- OnlyOffice local editor integration (`onlyoffice-integration.js`)
- Editor loads from vendor assets
- Documents open as Blob URLs
- Save via postMessage hook
- Single-user editing works

### Phase 2: Study the protocol
1. **Clone CryptPad's onlyoffice-editor repo.** Study the sdkjs + web-apps modifications.
2. **Build CryptPad's fork.** Run `make build` to produce the editor zip. Compare against upstream OnlyOffice.
3. **Trace the message protocol.** Run CryptPad locally with two tabs. Use browser DevTools to capture every postMessage between the outer frame and the sdkjs iframe. Document the message types and their payloads.
4. **Map CryptPad's Netflux messages to Streams message types.** Create the mapping table (above, in Message Types section).

### Phase 3: Build the shim
1. **Write `streams-shim.js`.** The core bridge:
   - Mock WebSocket constructor that intercepts sdkjs's connection
   - Message parser/serializer for the Document Server protocol
   - Streams message posting and subscription
   - User ID mapping (Streams participant ID → integer OO user ID)
   - Checkpoint creation and loading
   - Element lock management via Streams messages
2. **Test with two browser tabs.** Edit the same document simultaneously. Verify operations sync, cursors appear, locks work.

### Phase 4: Fork and build
1. **Fork `ONLYOFFICE/sdkjs` and `ONLYOFFICE/web-apps`** to `Qbix/sdkjs` and `Qbix/web-apps`
2. **Apply transport modifications.** Based on CryptPad's cp* branch diffs, replace the WebSocket transport initialization code to work with our shim.
3. **Write `build-fork.sh`.** Build script that produces the vendor assets from the fork source.
4. **Update `setup-vendor.sh`.** Option to build from fork instead of extracting from Docker.

### Phase 5: Encryption
1. Operations encrypted before posting to Streams, decrypted on receipt
2. Checkpoint files stored in Drops with HKDF-derived keys
3. OCP delegation chain for key exchange between participants
4. TEE attestation verification for Safecloud mode

### Phase 6: Production hardening
1. Reconnection handling (Streams WebSocket reconnect)
2. Conflict resolution edge cases
3. Large document performance (lazy checkpoint loading)
4. Concurrent checkpoint creation prevention
5. Browser tab visibility (pause/resume sync)
6. Mobile support

## What Streams already provides

No new Streams features are needed:

- **Message ordering** — server-assigned ordinals (monotonically increasing) ✅
- **Participant tracking** — who's currently editing ✅
- **Low-latency delivery** — WebSocket transport from Streams plugin ✅
- **File attachments** — for checkpoint saves ✅
- **Access control** — read/write/admin per stream ✅
- **Encryption** — via Drops integration ✅
- **Notifications** — when someone edits your document ✅

## Comparison: what you get

| Feature | Document Server | Forked sdkjs + Streams |
|---|---|---|
| Docs editing | ✅ Full toolbar | ✅ Same (sdkjs is the same code) |
| Sheets editing | ✅ Full toolbar + formulas | ✅ Same |
| Slides editing | ✅ Full toolbar | ✅ Same |
| Real-time collab | ✅ via WebSocket | ✅ via Streams messages |
| Connection limit | ❌ 20 (Community Edition) | ✅ Unlimited |
| Extra process | ❌ ~200MB RAM | ✅ None |
| Encryption | ❌ Not built-in | ✅ Native (Drops) |
| Access control | ❌ Separate auth | ✅ Streams permissions |
| Version history | ❌ Callback-based | ✅ Message log |
| File import/export | ✅ x2t server-side | ✅ x2t-wasm browser-side |
| Offline editing | ❌ Needs server | ✅ Tier 2 fallback |
