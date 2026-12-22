(function (Q, $) {

/**
 * @module Editors
 */

/**
 * Host-side sandbox manager for editor iframes.
 *
 * Creates a sandboxed iframe, loads the bridge page, and exposes
 * a postMessage-based API that mirrors direct editor calls.
 * Untrusted editor code (OnlyOffice, Univer, Fabric, CodeMirror)
 * runs inside the iframe and never touches the host page's DOM,
 * cookies, storage, or JS context.
 *
 * Config defaults come from `Q.config.Editors.sandbox` and can be
 * overridden per tool instance via `options.sandbox`, following the
 * same `Q.extend(serverConfig, instanceOptions)` pattern as
 * `Q.Users.login.options`.
 *
 * @class Q.Editors.Sandbox
 * @constructor
 * @param {HTMLElement|String} container  Element or ID to mount the iframe into
 * @param {Object} [options]
 *   @param {String|null}  [options.origin=null]
 *     `null` → opaque origin (sandbox without allow-same-origin).
 *     A URL like `'https://editors.example.com:9443'` → separate-origin
 *     mode (sandbox with allow-same-origin, iframe src on that origin).
 *   @param {String}  [options.bridgePath]       Override path to bridge.html
 *   @param {Number}  [options.resizeInterval=200]  Auto-grow poll interval (ms)
 */
Q.Editors.Sandbox = function Sandbox(container, options) {
    this.container = typeof container === 'string'
        ? document.getElementById(container) : container;
    this.options = Q.extend({},
        Q.getObject('Editors.sandbox', Q.config) || {},
        options
    );
    this._iframe      = null;
    this._handler     = null;
    this._listeners   = {};
    this._pending     = {};
    this._seq         = 0;
    this._ready       = false;
    this._resizeObs   = null;
    this._resizeTimer = null;
};

Q.Editors.Sandbox.prototype = {

    /**
     * Create the sandboxed iframe and initialise an editor engine inside it.
     *
     * @method init
     * @param {String} engine  One of 'codemirror', 'onlyoffice', 'univer', 'fabric'
     * @param {Object} [config]
     *   @param {Array}   [config.scripts]   JS URLs to load in bridge (auto-detected if omitted)
     *   @param {Array}   [config.styles]    CSS URLs to load in bridge
     *   @param {Object}  [config.config]    Engine-specific config passed through to the bridge
     *   @param {Boolean} [config.autoGrow=false]  Let the iframe grow with content (CodeMirror)
     * @return {Promise}  Resolves when the editor is ready for input
     */
    init: function (engine, config) {
        var self = this;
        config = config || {};
        return new Promise(function (resolve, reject) {
            var origin = self.options.origin || null;
            // allowSameOrigin: first-party "trusted" mode — the engine assets are
            // served from the host's own plugin folder, so the iframe needs
            // allow-same-origin to XHR them (OnlyOffice's sdkjs/fonts/wasm). Without
            // a separate origin AND without this, the iframe is opaque and the
            // engine cannot load its assets.
            var sameOrigin = self.options.allowSameOrigin || !!origin;

            // ── Create iframe ────────────────────────────────────
            var iframe = document.createElement('iframe');
            self._iframe = iframe;

            var sb = 'allow-scripts';
            if (sameOrigin) sb += ' allow-same-origin';
            iframe.setAttribute('sandbox', sb);
            iframe.setAttribute('allow', 'clipboard-read; clipboard-write');
            iframe.style.cssText = 'width:100%;border:none;display:block;'
                + (config.autoGrow ? 'height:auto;' : 'height:100%;');

            // ── Message handler ──────────────────────────────────
            self._handler = function (e) { self._onMessage(e); };
            window.addEventListener('message', self._handler);

            // ── Wait for bridge-ready, then send init ────────────
            self._on('bridge-ready', function () {
                // Absolute base: the bridge runs inside the iframe, so relative
                // plugin paths would resolve against the bridge's own location and
                // 404. Q.url() makes them absolute against the host origin.
                var base = origin || Q.url(Q.pluginBaseUrl('Editors'));
                self._post({
                    cmd:            'init',
                    engine:         engine,
                    scripts:        config.scripts || self._defaultScripts(engine, base),
                    styles:         config.styles  || self._defaultStyles(engine, base),
                    config:         config.config  || {},
                    autoGrow:       !!config.autoGrow,
                    resizeInterval: self.options.resizeInterval || 200,
                    size: {
                        width:  self.container.clientWidth,
                        height: self.container.clientHeight
                    }
                });
            });

            self._on('ready', function () {
                self._ready = true;
                self._setupContainerResize(!!config.autoGrow);
                resolve();
            });

            self._on('error', function (msg) {
                reject(new Error(msg.message || 'Sandbox init failed'));
            });

            // ── Mount ────────────────────────────────────────────
            self.container.innerHTML = '';
            self.container.appendChild(iframe);

            var bridgeSrc = origin
                ? origin + '/sandbox/bridge.html'
                : (self.options.bridgePath
                   || Q.pluginBaseUrl('Editors') + '/sandbox/bridge.html');
            iframe.src = bridgeSrc;
        });
    },

    /**
     * Save / export the current document.
     *
     * @method save
     * @param {String} [format]  Target format: 'pptx', 'pdf', 'docx', etc.
     * @return {Promise<Object>}  `{ buffer: ArrayBuffer, fileName, fileType }`
     */
    save: function (format) {
        return this._request({ cmd: 'save', format: format }).then(function (msg) {
            if (msg.error) throw new Error(msg.error);
            return { buffer: msg.buffer, fileName: msg.fileName, fileType: msg.fileType };
        });
    },

    /**
     * Import a file into the editor (OnlyOffice engine).
     * The buffer is transferred (zero-copy) to the bridge.
     *
     * @method importFile
     * @param {ArrayBuffer} buffer   Raw file bytes
     * @param {String}      fileName Original file name
     * @return {Promise<Object>}  `{ type: 'word'|'cell'|'slide' }`
     */
    importFile: function (buffer, fileName) {
        return this._request(
            { cmd: 'import', buffer: buffer, fileName: fileName },
            [buffer]
        ).then(function (msg) {
            if (msg.error) throw new Error(msg.error);
            return { type: msg.type };
        });
    },

    /**
     * Get the editor's text content (CodeMirror / text editors).
     *
     * @method getContent
     * @return {Promise<String|null>}
     */
    getContent: function () {
        return this._request({ cmd: 'getContent' }).then(function (msg) {
            return msg.content;
        });
    },

    /**
     * Set the editor's text content (CodeMirror / text editors).
     *
     * @method setContent
     * @param {String} content
     */
    setContent: function (content) {
        this._post({ cmd: 'setContent', content: content });
    },

    /**
     * Focus the editor iframe and the editor element inside it.
     * @method focus
     */
    focus: function () {
        if (this._iframe) this._iframe.focus();
        this._post({ cmd: 'focus' });
    },

    /**
     * Register an event listener.
     *
     * Events:
     *   'modified'      – { dirty: Boolean }
     *   'contentResize' – { height: Number }  (auto-grow mode)
     *   'error'         – { message: String }
     *
     * @method on
     * @param {String}   evt
     * @param {Function} fn
     * @return {Q.Editors.Sandbox} this (for chaining)
     */
    on: function (evt, fn) {
        this._on(evt, fn);
        return this;
    },

    /**
     * Destroy the sandbox: tear down the editor, remove the iframe,
     * detach all listeners.
     * @method destroy
     */
    destroy: function () {
        this._post({ cmd: 'destroy' });
        if (this._handler) {
            window.removeEventListener('message', this._handler);
            this._handler = null;
        }
        if (this._resizeObs)   { this._resizeObs.disconnect(); this._resizeObs = null; }
        if (this._resizeTimer) { clearInterval(this._resizeTimer); this._resizeTimer = null; }
        if (this._iframe)      { this._iframe.remove(); this._iframe = null; }
        this._listeners = {};
        this._pending   = {};
        this._ready     = false;
    },

    // ── Private ──────────────────────────────────────────────

    /** Post a message to the bridge iframe. */
    _post: function (msg, transfers) {
        if (!this._iframe || !this._iframe.contentWindow) return;
        this._iframe.contentWindow.postMessage(msg, '*', transfers || []);
    },

    /** Send a request and return a Promise that resolves with the response. */
    _request: function (msg, transfers) {
        var self = this;
        var id = 'r' + (++this._seq);
        msg.requestId = id;
        return new Promise(function (resolve) {
            self._pending[id] = resolve;
            self._post(msg, transfers);
        });
    },

    /** Handle incoming messages from the bridge. */
    _onMessage: function (e) {
        if (!this._iframe || e.source !== this._iframe.contentWindow) return;
        var msg = e.data;
        if (!msg || !msg.evt) return;

        // Resolve pending request callback
        if (msg.requestId && this._pending[msg.requestId]) {
            this._pending[msg.requestId](msg);
            delete this._pending[msg.requestId];
            return;
        }

        // Fire event listeners
        var arr = this._listeners[msg.evt];
        if (arr) {
            for (var i = 0; i < arr.length; i++) arr[i](msg);
        }
    },

    /** Internal listener registration. */
    _on: function (evt, fn) {
        if (!this._listeners[evt]) this._listeners[evt] = [];
        this._listeners[evt].push(fn);
    },

    /**
     * Monitor the container element for size changes and relay them
     * to the bridge. In auto-grow mode, also listen for contentResize
     * events from the bridge and adjust the iframe height.
     */
    _setupContainerResize: function (autoGrow) {
        var self = this;
        var lastW = 0, lastH = 0;

        // Auto-grow: bridge reports content height → host sizes iframe
        if (autoGrow) {
            self._on('contentResize', function (msg) {
                if (self._iframe) {
                    self._iframe.style.height = msg.height + 'px';
                }
            });
        }

        function check() {
            var w = self.container.clientWidth;
            var h = self.container.clientHeight;
            if (w !== lastW || h !== lastH) {
                lastW = w;
                lastH = h;
                self._post({ cmd: 'containerResize', width: w, height: h });
            }
        }

        // ResizeObserver for efficient monitoring
        if (typeof ResizeObserver !== 'undefined') {
            self._resizeObs = new ResizeObserver(check);
            self._resizeObs.observe(self.container);
        }

        // Interval backup — catches edge cases ResizeObserver misses
        // (parent layout changes that don't trigger an observation,
        //  or browsers where ResizeObserver is unavailable)
        self._resizeTimer = setInterval(check, self.options.resizeInterval || 200);
    },

    /** Default script URLs for each engine, relative to the plugin base. */
    _defaultScripts: function (engine, base) {
        switch (engine) {
            case 'onlyoffice': return [base + '/js/onlyoffice-integration.js'];
            case 'univer':     return [base + '/js/lib/univer-bundle.js'];
            case 'codemirror': return [base + '/js/lib/codemirror.min.js'];
            case 'fabric':     return [base + '/js/lib/fabric.min.js'];
            default:           return [];
        }
    },

    /** Default style URLs for each engine. */
    _defaultStyles: function (engine, base) {
        switch (engine) {
            case 'codemirror': return [base + '/css/codemirror.css'];
            default:           return [];
        }
    }
};

})(Q, Q.jQuery);
