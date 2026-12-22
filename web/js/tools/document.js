(function (Q, $) {

/**
 * @module Editors
 */

/**
 * Single document editor pane — sandboxed.
 *
 * All editor engines (OnlyOffice, Univer, Fabric.js, CodeMirror) run
 * inside a sandboxed iframe. The host page never loads untrusted editor
 * code. Interaction goes through postMessage via Q.Editors.Sandbox.
 *
 * Sandbox options merge server config with tool instance overrides:
 *   Q.extend({}, Q.config.Editors.sandbox, options.sandbox)
 *
 * Set `Editors.sandbox.origin` to a URL for separate-origin mode
 * (recommended for OnlyOffice — its internal XHR works). Leave `null`
 * (default) for opaque-origin mode (works for CodeMirror, Univer, Fabric).
 *
 * @class Editors document
 * @constructor
 * @param {Object} [options]
 *   @param {String}  [options.type='docs']        One of 'docs', 'sheets', 'slides', 'markdown'.
 *   @param {String}  [options.userId]              Local user identifier.
 *   @param {String}  [options.streamName]          Streams stream name for collaboration.
 *   @param {String}  [options.jetUrl]              Jet server URL.
 *   @param {String}  [options.lang]                Editor UI language (BCP-47). Default: browser language.
 *   @param {Boolean} [options.readOnly]            Open in view mode.
 *   @param {Boolean} [options.useOnlyOffice]       Force OnlyOffice even if not auto-detected.
 *   @param {Object}  [options.sandbox]             Override sandbox options (origin, resizeInterval, bridgePath).
 *   @param {Q.Event} [options.onReady]             Fired when the editor is initialised and ready for input.
 *   @param {Q.Event} [options.onSync]              Fired after a remote sync is applied.
 *   @param {Q.Event} [options.onError]             Fired on error.
 *   @param {Q.Event} [options.onModeDetected]      Fired with the engine name when chosen.
 */
Q.Tool.define('Editors/document', function (options) {
    var tool  = this;
    var state = tool.state;

    // These tools don't declare text via Q.Text.addFor, so tool.text can be
    // undefined when activated on a page that didn't preload Editors text —
    // without this guard the constructor throws here (before refresh), and
    // Q.activate swallows it, leaving an empty, unrendered editor element.
    tool.text = tool.text || {};

    state.lang = state.lang
        || (navigator.language || 'en').split('-')[0];

    tool.text.document = Q.extend({
        EditorReady: 'Editor ready',
        EditorError: 'Editor failed to load'
    }, tool.text.document || {});

    tool.refresh();
},

/* ── default state ─────────────────────────────────────────── */
{
    type:           'docs',
    userId:         null,
    streamName:     null,
    jetUrl:         null,
    lang:           null,
    readOnly:       false,
    useOnlyOffice:  false,
    headerColor:    null,      // recolor the editor header to match the file-type icon
    sandbox:        {},        // per-instance sandbox option overrides

    // internal
    _engine:        null,      // 'onlyoffice' | 'univer' | 'fabric' | 'codemirror'
    _sandbox:       null,      // Q.Editors.Sandbox instance
    _provider:      null,      // SafecloudYjsProvider
    _ydoc:          null,      // Y.Doc
    _streamInfo:    null,      // { publisherId, streamName, fileType }

    onReady:        new Q.Event(),
    onSync:         new Q.Event(),
    onError:        new Q.Event(),
    onModeDetected: new Q.Event()
},

/* ── methods ───────────────────────────────────────────────── */
{
    /**
     * Detect the best engine and render the editor in a sandboxed iframe.
     * @method refresh
     */
    refresh: function () {
        var tool  = this;
        var state = tool.state;
        var $te   = $(tool.element);
        var type  = state.type;

        // The tool's layout stylesheet (gives the editor area a real height so
        // the sandboxed iframe doesn't collapse to the 150px HTML default).
        Q.addStylesheet(Q.url(Q.pluginBaseUrl('Editors') + '/css/tools/document.css'));

        // Detect engine
        var ooAvailable = state.useOnlyOffice || Q.Editors.ooAvailable;

        if (type === 'markdown') {
            state._engine = 'codemirror';
        } else if (ooAvailable) {
            state._engine = 'onlyoffice';
        } else if (type === 'slides') {
            state._engine = 'fabric';
        } else {
            state._engine = 'univer';
        }

        Q.handle(state.onModeDetected, tool, [state._engine]);

        // Build DOM
        $te.addClass('Editors-document')
           .addClass('Editors-document-' + type)
           .attr('data-engine', state._engine);

        $te.html('<div class="Editors-document-toolbar"></div>'
               + '<div class="Editors-document-editor"></div>');

        tool._initSandbox();
    },

    /**
     * Get the sandbox instance (replaces direct editor handle).
     * @method editor
     * @return {Q.Editors.Sandbox|null}
     */
    editor: function () {
        return this.state._sandbox;
    },

    /**
     * Get the Yjs provider (if collaboration is active).
     * The provider runs on the host side, never inside the sandbox.
     * @method provider
     * @return {Object|null}
     */
    provider: function () {
        return this.state._provider;
    },

    /**
     * Import a file into the editor.
     *
     * Reads the file into an ArrayBuffer, transfers it to the sandbox
     * (zero-copy), and lets the engine handle conversion + loading.
     *
     * @method importFile
     * @param {File|Blob} file           The file to import.
     * @param {Object}    [streamInfo]   Optional { publisherId, streamName }
     * @return {Promise}
     */
    importFile: function (file, streamInfo) {
        var tool    = this;
        var state   = tool.state;
        var sandbox = state._sandbox;

        if (!sandbox) {
            return Promise.reject(new Error('Sandbox not initialised'));
        }

        return file.arrayBuffer().then(function (buf) {
            return sandbox.importFile(buf, file.name || 'imported');
        }).then(function (result) {
            if (streamInfo) {
                state._streamInfo = streamInfo;
                state._streamInfo.fileType = (file.name || '').split('.').pop() || 'docx';
            }
            var typeMap = { word: 'docs', cell: 'sheets', slide: 'slides' };
            if (result.type && typeMap[result.type]) {
                state.type = typeMap[result.type];
            }
            Q.handle(state.onReady, tool, []);
        });
    },

    /**
     * Export the current document to a file format.
     *
     * @method exportAs
     * @param {String} format  Target extension: 'pdf', 'docx', 'pptx', etc.
     * @return {Promise<{buffer: ArrayBuffer, fileName: String, fileType: String}>}
     */
    exportAs: function (format) {
        var sandbox = this.state._sandbox;
        if (!sandbox) return Promise.reject(new Error('No sandbox'));
        return sandbox.save(format);
    },

    /**
     * Save the current document to its associated Streams/file stream.
     *
     * @method saveToStream
     * @param {Object} [opts]
     *   @param {String} [opts.format]  Override export format.
     * @return {Promise}
     */
    saveToStream: function (opts) {
        var tool  = this;
        var state = tool.state;
        opts = opts || {};

        if (!state._streamInfo) {
            return Promise.reject(
                new Error('No Streams/file associated — use importFile with streamInfo')
            );
        }

        var format = opts.format || state._streamInfo.fileType || 'docx';

        return tool.exportAs(format).then(function (result) {
            if (typeof Q === 'undefined' || !Q.Streams) {
                return result;
            }

            return new Promise(function (resolve, reject) {
                Q.Streams.get(
                    state._streamInfo.publisherId,
                    state._streamInfo.streamName,
                    function (err, stream) {
                        if (err) return reject(err);
                        stream.setAttribute('file', {
                            name: result.fileName,
                            type: result.fileType,
                            size: result.buffer.byteLength
                        });
                        stream.save({ onSave: function () { resolve(result); } });
                    }
                );
            });
        });
    },

    /**
     * Clean up the sandbox, provider, and Y.Doc.
     * @method teardown
     */
    teardown: function () {
        var state = this.state;
        if (state._provider) {
            try { state._provider.disconnect(); } catch (e) {}
            state._provider = null;
        }
        if (state._sandbox) {
            state._sandbox.destroy();
            state._sandbox = null;
        }
        if (state._ydoc) {
            try { state._ydoc.destroy(); } catch (e) {}
            state._ydoc = null;
        }
    },

    /**
     * Connect to a Streams-backed collaboration session.
     *
     * The Yjs provider and crypto run on the HOST side (trusted code),
     * never inside the sandbox. Editing operations will be relayed
     * between the sandbox and the provider via postMessage (Phase 2).
     *
     * @method connectStream
     * @param {Object} opts
     *   @param {String}   opts.jetUrl
     *   @param {String}   opts.publisherId
     *   @param {String}   opts.streamName
     *   @param {Function} opts.encryptUpdate
     *   @param {Function} opts.decryptUpdate
     */
    connectStream: function (opts) {
        var tool  = this;
        var state = tool.state;

        if (typeof Y === 'undefined' || typeof SafecloudYjsProvider === 'undefined') {
            console.warn('[Editors/document] Yjs or SafecloudYjsProvider not loaded');
            return;
        }

        var ydoc = new Y.Doc();
        state._ydoc = ydoc;

        var provider = new SafecloudYjsProvider(ydoc, {
            jetUrl:        opts.jetUrl,
            publisherId:   opts.publisherId,
            streamName:    opts.streamName,
            userId:        state.userId,
            encryptUpdate: opts.encryptUpdate,
            decryptUpdate: opts.decryptUpdate
        });

        state._provider = provider;
        provider.connect();

        provider.on('synced', function () {
            Q.handle(state.onSync, tool, []);
        });
    },

    // ── Private ──────────────────────────────────────────────

    /**
     * Create the sandboxed iframe and initialise the detected engine.
     * @method _initSandbox
     * @private
     */
    _initSandbox: function () {
        var tool     = this;
        var state    = tool.state;
        var editorEl = tool.element.querySelector('.Editors-document-editor');

        // Merge sandbox options: server defaults ← tool instance overrides
        // Pattern: Q.extend({}, Q.config.Editors.sandbox, options.sandbox)
        var sandboxOpts = Q.extend({},
            Q.getObject('Editors.sandbox', Q.config) || {},
            state.sandbox
        );

        var sandbox = new Q.Editors.Sandbox(editorEl, sandboxOpts);
        state._sandbox = sandbox;

        // ── Build engine-specific config ─────────────────────
        var engineConfig = {};
        var autoGrow     = false;
        var origin       = sandboxOpts.origin || null;

        switch (state._engine) {
            case 'codemirror':
                engineConfig = {
                    mode:        'markdown',
                    placeholder: '# Start writing…'
                };
                autoGrow = true;
                break;

            case 'onlyoffice':
                var fileTypeMap = { docs: 'docx', sheets: 'xlsx', slides: 'pptx' };
                var ft = fileTypeMap[state.type] || 'docx';

                // Vendor base URL — must be reachable from inside the sandbox.
                // With a separate origin, vendor is on that origin.
                // With opaque origin, vendor is on the host server
                // (reachable via <script> tags but not via XHR — OnlyOffice
                //  may need separate-origin mode for full functionality).
                var vendorBase = Q.getObject('Editors.onlyoffice.vendorPath', Q.config)
                    || (Q.url(Q.pluginBaseUrl('Editors')) + '/vendor/');
                if (origin) {
                    vendorBase = origin + '/vendor/';
                }

                engineConfig = {
                    fileType: ft,
                    title:    (state.streamName || 'Untitled') + '.' + ft,
                    mode:     state.readOnly ? 'view' : 'edit',
                    lang:     state.lang,
                    baseUrl:  vendorBase,
                    headerColor: state.headerColor || null,
                    user:     { id: state.userId || 'user-1', name: state.userId || 'User' }
                };
                break;

            case 'univer':
                engineConfig = { type: state.type };
                break;

            case 'fabric':
                engineConfig = {
                    width:  editorEl.clientWidth  || 960,
                    height: editorEl.clientHeight || 540
                };
                break;
        }

        // ── Listen for sandbox events ────────────────────────
        sandbox.on('modified', function (msg) {
            // Future: fire a tool-level event for dirty tracking
        });

        sandbox.on('error', function (msg) {
            Q.handle(state.onError, tool, [new Error(msg.message)]);
        });

        // ── Init ─────────────────────────────────────────────
        sandbox.init(state._engine, {
            config:   engineConfig,
            autoGrow: autoGrow
        }).then(function () {
            Q.handle(state.onReady, tool, []);
        }).catch(function (err) {
            Q.handle(state.onError, tool, [err]);
        });
    }
});

})(Q, Q.jQuery);
