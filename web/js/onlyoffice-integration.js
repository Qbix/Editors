/**
 * onlyoffice-integration.js
 *
 * Integrates the OnlyOffice local (client-side) editor with the Editors plugin.
 * No Document Server required — the editor runs entirely in the browser from
 * static assets in web/vendor/.
 *
 * Phase 1: Single-user editing with file save to Drops/local
 * Phase 2: Streams shim for real-time collaboration
 *
 * Based on @onlyoffice-local/core (MIT) patterns.
 */

(function (global) {
    'use strict';

    var VENDOR_BASE = '../vendor/';
    var API_SCRIPT  = VENDOR_BASE + 'web-apps/apps/api/documents/api.js';

    // ── File type detection ─────────────────────────────────────────────────

    var CELL_TYPES  = { xls:1, xlsx:1, xlsm:1, xlt:1, xltx:1, ods:1, csv:1 };
    var SLIDE_TYPES = { ppt:1, pptx:1, pptm:1, pot:1, potx:1, odp:1, pps:1, ppsx:1 };
    var PDF_TYPES   = { pdf:1, djvu:1, xps:1 };

    function detectType(ext) {
        ext = (ext || '').toLowerCase().replace(/^\./, '');
        if (CELL_TYPES[ext])  return 'cell';
        if (SLIDE_TYPES[ext]) return 'slide';
        if (PDF_TYPES[ext])   return 'pdf';
        return 'word';
    }

    // ── API loader ──────────────────────────────────────────────────────────

    var _apiLoaded = false;
    var _apiLoading = null;

    function loadDocsApi(baseUrl) {
        if (_apiLoaded && global.DocsAPI) return Promise.resolve();
        if (_apiLoading) return _apiLoading;

        var src = (baseUrl || VENDOR_BASE) + 'web-apps/apps/api/documents/api.js';
        _apiLoading = new Promise(function (resolve, reject) {
            var script = document.createElement('script');
            script.src = src;
            script.async = true;
            script.onload = function () {
                if (!global.DocsAPI) {
                    reject(new Error('DocsAPI did not mount. Check vendor/ path.'));
                    return;
                }
                _apiLoaded = true;
                resolve();
            };
            script.onerror = function () {
                _apiLoading = null;
                reject(new Error('Failed to load OnlyOffice from ' + src));
            };
            document.head.appendChild(script);
        });
        return _apiLoading;
    }

    // ── Blank document templates ─────────────────────────────────────────────

    var _blankTemplates = null;
    var _blankLoading = null;

    function loadBlankTemplates(baseUrl) {
        if (_blankTemplates) return Promise.resolve();
        if (_blankLoading) return _blankLoading;
        var src = (baseUrl || VENDOR_BASE) + 'blank-templates.json';
        _blankLoading = new Promise(function (resolve) {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', src, true);
            xhr.onload = function () {
                if (xhr.status === 200) {
                    try { _blankTemplates = JSON.parse(xhr.responseText); } catch (e) {}
                }
                resolve();
            };
            xhr.onerror = function () { resolve(); };
            xhr.send();
        });
        return _blankLoading;
    }

    // ── Check if vendor assets exist ────────────────────────────────────────

    function checkVendorAvailable(baseUrl) {
        var src = (baseUrl || VENDOR_BASE) + 'web-apps/apps/api/documents/api.js';
        return new Promise(function (resolve) {
            var xhr = new XMLHttpRequest();
            xhr.open('HEAD', src, true);
            xhr.onload = function () { resolve(xhr.status >= 200 && xhr.status < 400); };
            xhr.onerror = function () { resolve(false); };
            xhr.send();
        });
    }

    // ── Editor creation ─────────────────────────────────────────────────────

    /**
     * Create an OnlyOffice editor in a container.
     *
     * @param {string|HTMLElement} container - Element ID or element to mount into
     * @param {Object} opts
     * @param {string}      opts.fileType   - 'docx', 'xlsx', 'pptx', etc.
     * @param {string}      [opts.title]    - Document title
     * @param {string}      [opts.mode]     - 'edit' or 'view' (default: 'edit')
     * @param {string}      [opts.lang]     - Editor language (default: 'en')
     * @param {string}      [opts.baseUrl]  - Vendor base URL (default: './vendor/')
     * @param {Blob|ArrayBuffer|string} [opts.document] - Initial document content
     * @param {Object}      [opts.user]     - { id, name } for collaboration
     * @param {Function}    [opts.onReady]  - Called when editor is ready
     * @param {Function}    [opts.onSave]   - Called with save result
     * @param {Function}    [opts.onError]  - Called on error
     * @returns {Promise<Object>} Editor handle
     */
    function createEditor(container, opts) {
        opts = opts || {};
        var baseUrl = opts.baseUrl || VENDOR_BASE;
        var containerEl = typeof container === 'string'
            ? document.getElementById(container)
            : container;

        if (!containerEl) {
            return Promise.reject(new Error('Container not found: ' + container));
        }

        return Promise.all([loadDocsApi(baseUrl), loadBlankTemplates(baseUrl)]).then(function () {
            var mountId = 'oo-editor-' + (++_mountSeq);
            var mount = document.createElement('div');
            mount.id = mountId;
            mount.style.width = '100%';
            mount.style.height = '100%';
            containerEl.innerHTML = '';
            containerEl.appendChild(mount);

            // Resolve document content
            var docContent = opts.document || null; // string (binary data) or Blob/ArrayBuffer
            // Track a blob:/http: document URL (if any) so destroy() can revoke it.
            var docUrl = (typeof docContent === 'string'
                && (docContent.indexOf('blob:') === 0 || docContent.indexOf('http') === 0))
                ? docContent : null;
            var fileType = opts.fileType || 'docx';
            var documentType = detectType(fileType);
            var docTitle = opts.title || ('Untitled.' + fileType);

            // Resolve the bytes OnlyOffice should open. asc_openDocument's `buf`
            // accepts either the XLSY/DOCY/PPTY string form (blank templates) or
            // the raw internal binary as a Uint8Array (what x2t/convertDocument
            // returns). The original code only handled the string form, so a
            // converted document (a Uint8Array) fell through and the editor
            // opened blank.
            var binData = null;
            if (docContent instanceof Uint8Array) {
                binData = docContent;
            } else if (docContent instanceof ArrayBuffer) {
                binData = new Uint8Array(docContent);
            } else if (typeof docContent === 'string' && docContent.indexOf('http') !== 0 && docContent.indexOf('blob:') !== 0) {
                // Raw binary data string (DOCY/XLSY/PPTY format)
                binData = docContent;
            } else if (!docContent && _blankTemplates && _blankTemplates[fileType]) {
                binData = _blankTemplates[fileType];
            }
            // Media (images extracted from the source document) keyed by the
            // path OnlyOffice references them under, as object URLs.
            var imageUrls = opts.media || null;

            var config = {
                documentType: documentType,
                document: {
                    fileType: fileType,
                    key: 'doc-' + Date.now() + '-' + Math.random().toString(36).substr(2, 6),
                    title: docTitle,
                    url: docTitle,
                    permissions: { edit: true, chat: false, protect: false }
                },
                editorConfig: {
                    mode: opts.mode || 'edit',
                    lang: opts.lang || 'en',
                    user: opts.user || { id: 'user-1', name: 'User' },
                    customization: {
                        autosave: false,
                        forcesave: false,
                        compactHeader: false,
                        toolbarNoTabs: false,
                        hideRightMenu: true,
                        hideLeftMenu: true,
                        chat: false,
                        comments: true,
                        zoom: 100,
                        help: false,
                        about: false,
                        anonymous: { request: false, label: 'Guest' },
                        features: { spellcheck: { change: false } }
                    }
                },
                events: {
                    onAppReady: function () {
                        // Register extracted images first, then open the document
                        // (mirrors onlyoffice-web-local's own open sequence).
                        if (imageUrls && Object.keys(imageUrls).length) {
                            docEditor.sendCommand({
                                command: 'asc_setImageUrls',
                                data: { urls: imageUrls }
                            });
                        }
                        // Send the document binary data to open it
                        if (binData) {
                            docEditor.sendCommand({
                                command: 'asc_openDocument',
                                data: { buf: binData }
                            });
                        }
                        if (opts.onReady) opts.onReady();
                    },
                    onDocumentReady: function () {
                        // Hook the download mechanism for saves
                        _hookSave(containerEl);
                        // Recolor the editor's header bar to match the caller's
                        // colour (the file-type icon's primary colour).
                        if (opts.headerColor) {
                            _applyHeaderColor(containerEl, opts.headerColor);
                        }
                    },
                    onDocumentStateChange: function (event) {
                        // event.data = true when doc is modified
                    },
                    onError: function (event) {
                        if (opts.onError) opts.onError(event.data);
                    }
                }
            };

            var docEditor = new global.DocsAPI.DocEditor(mountId, config);

            return {
                editor: docEditor,
                config: config,

                /** Save the current document. Returns Promise<{buffer, fileName, fileType}> */
                save: function (format) {
                    return _performSave(containerEl, docEditor, format);
                },

                /** Switch document type */
                setDocument: function (doc, fileType, title) {
                    docEditor.destroyEditor();
                    return createEditor(container, Object.assign({}, opts, {
                        document: doc,
                        fileType: fileType || opts.fileType,
                        title: title || opts.title
                    }));
                },

                /** Clean up */
                destroy: function () {
                    try { docEditor.destroyEditor(); } catch (e) {}
                    if (docUrl && docUrl.indexOf('blob:') === 0) {
                        URL.revokeObjectURL(docUrl);
                    }
                    containerEl.innerHTML = '';
                }
            };
        });
    }

    var _mountSeq = 0;

    /**
     * Recolor the OnlyOffice header bar (`#box-document-title` and the sheet-tab
     * strip) to a given colour, so the editor matches the file-type icon. The
     * editor runs in a same-origin iframe, so we can reach its document and
     * inject a stylesheet. The header renders slightly after onDocumentReady, so
     * retry a few times.
     */
    function _applyHeaderColor(containerEl, color) {
        var tries = 0;
        function apply() {
            tries++;
            var iframe = containerEl.querySelector('iframe');
            var doc = null;
            try { doc = iframe && iframe.contentDocument; } catch (e) { doc = null; }
            if (!doc || !doc.head) {
                if (tries < 20) { setTimeout(apply, 250); }
                return;
            }
            var id = 'oo-header-color';
            var style = doc.getElementById(id);
            if (!style) {
                style = doc.createElement('style');
                style.id = id;
                doc.head.appendChild(style);
            }
            // #box-document-title is the coloured title bar; .tabs carries the
            // sheet-tab strip (spreadsheets) which shares the header colour.
            style.textContent =
                '#box-document-title, #box-document-title .extra,'
                + ' .toolbar.editor-colored, #box-doc-name,'
                + ' .statusbar .cnt-lang, #box-document-title .hedset > .btn-slot .icon { }'
                + '#box-document-title, #box-document-title .extra,'
                + ' .asc-sheet-tabs, .statusBarBox .box-tabs, .tabs.short {'
                + ' background-color: ' + color + ' !important; }';
            // The header may repaint after a late layout pass; keep it a moment.
            if (tries < 8) { setTimeout(apply, 400); }
        }
        apply();
    }

    // ── Save mechanism ──────────────────────────────────────────────────────
    // Based on onlyoffice-local/core saveStream pattern:
    // Hook AscCommon.DownloadFileFromBytes in the editor iframe to intercept
    // file bytes instead of triggering a browser download.

    var STREAM_TYPE = 'onlyoffice-file-stream';
    var _pendingResolve = null;
    var _pendingReject = null;

    function _hookSave(container) {
        var iframe = container.querySelector('iframe');
        if (!iframe || !iframe.contentWindow) return;

        try {
            var win = iframe.contentWindow;
            if (!win.AscCommon || typeof win.AscCommon.DownloadFileFromBytes !== 'function') {
                // Retry — editor may still be loading
                setTimeout(function () { _hookSave(container); }, 500);
                return;
            }

            var original = win.AscCommon.DownloadFileFromBytes;
            if (original.__ooHooked) return;

            var hooked = function (data, fileName, mime) {
                // Post the bytes to the host page
                var buffer = data instanceof ArrayBuffer ? data
                    : data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
                    : data;
                window.postMessage({
                    type: STREAM_TYPE,
                    buffer: buffer,
                    fileName: fileName,
                    mime: mime
                }, '*');

                // Skip browser download if this was an imperative save
                if (!window.OO_FILE_STREAM_ONLY) {
                    original.call(win.AscCommon, data, fileName, mime);
                }
            };
            hooked.__ooHooked = true;
            win.AscCommon.DownloadFileFromBytes = hooked;
        } catch (e) {
            // Cross-origin iframe — can't hook
        }
    }

    function _performSave(container, docEditor, format) {
        return new Promise(function (resolve, reject) {
            var timer;

            function onMessage(event) {
                if (!event.data || event.data.type !== STREAM_TYPE) return;
                window.removeEventListener('message', onMessage);
                clearTimeout(timer);
                window.OO_FILE_STREAM_ONLY = false;
                resolve({
                    buffer: event.data.buffer,
                    fileName: event.data.fileName,
                    fileType: (event.data.fileName || '').split('.').pop() || format || 'docx'
                });
            }

            window.addEventListener('message', onMessage);
            window.OO_FILE_STREAM_ONLY = true;

            timer = setTimeout(function () {
                window.removeEventListener('message', onMessage);
                window.OO_FILE_STREAM_ONLY = false;
                reject(new Error('Save timed out after 60s'));
            }, 60000);

            if (format) {
                docEditor.downloadAs(format);
            } else {
                docEditor.downloadAs();
            }
        });
    }

    // ── Phase 2: Streams Shim ───────────────────────────────────────────────
    //
    // When Qbix Streams is available, the shim intercepts the editor's
    // collaboration WebSocket and routes editing operations through
    // Streams messages instead of the Document Server.
    //
    // Architecture:
    // 1. Editor opens WebSocket to collaborate → shim intercepts
    // 2. Local edits → posted as Streams/message to the document stream
    // 3. Remote edits → received as Streams/message subscriptions
    // 4. The stream ID is derived from the document key
    //
    // This is Phase 2 work — not yet implemented.

    var StreamsShim = {
        /**
         * Create a Streams-backed collaboration shim.
         * @param {string} streamName - Streams stream name for this document
         * @param {Object} Q - Qbix Q object
         * @returns {Object} Shim with connect/disconnect/send methods
         */
        create: function (streamName, Q) {
            if (!Q || !Q.Streams) {
                console.warn('[Editors] Q.Streams not available — no collaboration');
                return null;
            }

            // The shim would:
            // 1. Subscribe to the stream for remote editing operations
            // 2. Intercept WebSocket.send in the editor iframe
            // 3. Post intercepted operations as stream messages
            // 4. Deliver received stream messages as WebSocket.onmessage events

            return {
                connect: function () {
                    // TODO: Subscribe to stream, set up message relay
                },
                disconnect: function () {
                    // TODO: Unsubscribe
                },
                send: function (operation) {
                    // TODO: Post operation as Streams message
                }
            };
        }
    };

    // ── File import (convert any supported format → open in editor) ────────
    //
    // Uses the x2t-wasm converter bundled in onlyoffice-web-local.
    // Supported input: docx, doc, odt, rtf, txt, html, epub, fb2,
    //                  xlsx, xls, ods, csv, xlsm, xlsb,
    //                  pptx, ppt, odp, ppsx, pdf, djvu, xps
    //
    // Returns the internal binary format (DOCY/XLSY/PPTY string) that
    // can be passed as opts.document to createEditor.

    var _x2tReady = false;
    var _x2tModule = null;

    /**
     * Import a file by converting it to OnlyOffice internal format.
     *
     * @param {File} file - File object to import
     * @param {string} [baseUrl] - Vendor base URL
     * @returns {Promise<{bin: Uint8Array|string, type: string, media: Object}>}
     *   bin:   internal binary data (pass to createEditor as opts.document)
     *   type:  'word' | 'cell' | 'slide'
     *   media: extracted media files as { path: blobUrl }
     */
    function importFile(file, baseUrl) {
        // Prefer the onlyoffice-web-local convertDocument API when present (it is
        // a Vue component library, so this is usually only available when the
        // host app bundles Vue); otherwise use the x2t-wasm converter directly.
        if (global.OnlyOfficeWebLocal && global.OnlyOfficeWebLocal.convertDocument) {
            return global.OnlyOfficeWebLocal.convertDocument(file);
        }

        var base = baseUrl || VENDOR_BASE;
        return _ensureX2t(base).then(function () {
            return file.arrayBuffer();
        }).then(function (buf) {
            var ext = (file.name || '').split('.').pop().toLowerCase();
            var uint8 = new Uint8Array(buf);
            var sanitized = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
            var inputPath = '/working/' + sanitized;
            var outputPath = inputPath + '.bin';

            _x2tModule.FS.writeFile(inputPath, uint8);

            var params = '<?xml version="1.0" encoding="utf-8"?>'
                + '<TaskQueueDataConvert xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">'
                + '<m_sFileFrom>' + inputPath + '</m_sFileFrom>'
                + '<m_sThemeDir>/working/themes</m_sThemeDir>'
                + '<m_sFileTo>' + outputPath + '</m_sFileTo>'
                + '<m_bIsNoBase64>false</m_bIsNoBase64>'
                + '</TaskQueueDataConvert>';

            _x2tModule.FS.writeFile('/working/params.xml', params);
            // This x2t wasm build exports the converter as `main1` (invoked via
            // ccall), not `_ASC_convertDocument`. A non-zero return is a failure.
            var rc = _x2tModule.ccall('main1', 'number', ['string'], ['/working/params.xml']);
            if (rc !== 0) { throw new Error('x2t conversion failed (code ' + rc + ')'); }

            var bin = _x2tModule.FS.readFile(outputPath);
            var type = detectType(ext);

            // Extract media
            var media = {};
            try {
                var mediaFiles = _x2tModule.FS.readdir('/working/media/')
                    .filter(function (f) { return f !== '.' && f !== '..'; });
                mediaFiles.forEach(function (f) {
                    var data = _x2tModule.FS.readFile('/working/media/' + f, { encoding: 'binary' });
                    var blob = new Blob([data]);
                    media['media/' + f] = URL.createObjectURL(blob);
                });
            } catch (e) {}

            return { bin: bin, type: type, media: media };
        });
    }

    var _x2tPromise = null;
    var X2T_WORKING_DIRS = ['/working', '/working/media', '/working/fonts', '/working/themes'];
    var X2T_INIT_TIMEOUT = 60000;

    function _ensureX2t(base) {
        if (_x2tReady && _x2tModule) return Promise.resolve();
        if (_x2tPromise) return _x2tPromise;
        // x2t.js is an Emscripten module: `window.Module` exists at script.onload
        // but the wasm runtime isn't ready until onRuntimeInitialized fires, and
        // the /working dirs must exist before any FS.writeFile. Mirror the
        // onlyoffice-web-local init sequence exactly.
        _x2tPromise = new Promise(function (resolve, reject) {
            var script = document.createElement('script');
            script.src = base + 'wasm/x2t/x2t.js';
            script.onload = function () {
                var M = global.Module;
                if (!M) { reject(new Error('x2t module did not load')); return; }
                var timer = setTimeout(function () {
                    if (!_x2tReady) { reject(new Error('x2t init timeout')); }
                }, X2T_INIT_TIMEOUT);
                var finish = function () {
                    try {
                        clearTimeout(timer);
                        X2T_WORKING_DIRS.forEach(function (d) {
                            try { M.FS.mkdir(d); } catch (e) {}
                        });
                        _x2tModule = M;
                        _x2tReady = true;
                        resolve();
                    } catch (e) { reject(e); }
                };
                // If the runtime is already up (ccall present), finish now;
                // otherwise wait for the Emscripten hook.
                if (typeof M.ccall === 'function' && M.calledRun) { finish(); }
                else {
                    var prev = M.onRuntimeInitialized;
                    M.onRuntimeInitialized = function () { if (prev) { try { prev(); } catch (e) {} } finish(); };
                }
            };
            script.onerror = function () {
                reject(new Error('Failed to load x2t.js'));
            };
            document.head.appendChild(script);
        });
        _x2tPromise['catch'](function () { _x2tPromise = null; });
        return _x2tPromise;
    }

    /**
     * Export the current editor content to a file format.
     *
     * @param {HTMLElement} container - The editor container element
     * @param {Object} docEditor - The DocEditor instance
     * @param {string} format - Target format: 'docx', 'pdf', 'odt', 'xlsx', 'csv', 'pptx', etc.
     * @returns {Promise<{buffer: ArrayBuffer, fileName: string, fileType: string}>}
     */
    function exportAs(container, docEditor, format) {
        return _performSave(container, docEditor, format);
    }

    // ── Format maps for UI ─────────────────────────────────────────────────

    var IMPORT_FORMATS = {
        word: ['docx','doc','odt','rtf','txt','html','epub','fb2','docm','dotx','dotm'],
        cell: ['xlsx','xls','ods','csv','xlsm','xltx','xltm','xlsb','fods'],
        slide: ['pptx','ppt','odp','ppsx','pptm','potx','potm','fodp'],
        pdf: ['pdf','djvu','xps']
    };

    var EXPORT_FORMATS = {
        word: ['docx','odt','rtf','txt','html','epub','pdf'],
        cell: ['xlsx','ods','csv','pdf'],
        slide: ['pptx','odp','pdf']
    };

    // ── Exports ─────────────────────────────────────────────────────────────

    global.OnlyOfficeIntegration = {
        checkVendorAvailable: checkVendorAvailable,
        createEditor: createEditor,
        loadDocsApi: loadDocsApi,
        detectType: detectType,
        importFile: importFile,
        exportAs: exportAs,
        IMPORT_FORMATS: IMPORT_FORMATS,
        EXPORT_FORMATS: EXPORT_FORMATS,
        StreamsShim: StreamsShim,
        VENDOR_BASE: VENDOR_BASE
    };

})(window);
