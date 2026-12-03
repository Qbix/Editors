(function (Q, $) {

/**
 * @module Editors
 * @main Editors
 */

/**
 * Editors plugin namespace.
 *
 * All editor engines run inside sandboxed iframes — no untrusted
 * editor code is loaded on the host page. See Q.Editors.Sandbox.
 *
 * @class Editors
 * @static
 */
var Editors = Q.Editors = Q.plugins.Editors = {

    /**
     * Whether OnlyOffice vendor assets are available.
     * Detected during plugin init via HEAD request to the vendor path.
     * No untrusted scripts are loaded for this check.
     * @property ooAvailable
     * @type Boolean
     */
    ooAvailable: false,

    /**
     * The detected OnlyOffice vendor base URL (if available).
     * @property ooVendorBase
     * @type String|null
     */
    ooVendorBase: null,

    /**
     * Supported editor modes from config.
     * @property modes
     * @type Array
     */
    modes: [],

    /**
     * Detect OnlyOffice vendor availability via HEAD request.
     *
     * This does NOT load any OnlyOffice code on the host page.
     * It only checks whether the vendor assets exist at the
     * configured path, so the tool can decide which engine to use.
     *
     * @method detectOnlyOffice
     * @static
     * @return {Promise<Boolean>}
     */
    detectOnlyOffice: function () {
        var vendorBase = Q.getObject('Editors.onlyoffice.vendorPath', Q.config)
            || Q.pluginBaseUrl('Editors') + '/vendor/';
        var apiUrl = vendorBase + 'web-apps/apps/api/documents/api.js';

        return new Promise(function (resolve) {
            var xhr = new XMLHttpRequest();
            xhr.open('HEAD', apiUrl, true);
            xhr.onload = function () {
                var ok = xhr.status >= 200 && xhr.status < 400;
                Editors.ooAvailable = ok;
                Editors.ooVendorBase = ok ? vendorBase : null;
                resolve(ok);
            };
            xhr.onerror = function () {
                Editors.ooAvailable = false;
                Editors.ooVendorBase = null;
                resolve(false);
            };
            xhr.send();
        });
    },

    /**
     * Get the user's preferred editor language.
     * Falls back to navigator.language, then 'en'.
     * @method lang
     * @static
     * @return {String} Two-letter language code.
     */
    lang: function () {
        return Q.getObject('Editors.lang', Q.config)
            || (navigator.language || 'en').split('-')[0];
    },

    /**
     * Create a stub crypto provider for local/demo use.
     * Maps CIDs to in-memory blobs. Not for production.
     * @method stubCrypto
     * @static
     * @return {Object} { encryptUpdate, decryptUpdate }
     */
    stubCrypto: function () {
        var store = {};
        return {
            encryptUpdate: function (uint8array) {
                var cid = 'stub-' + Date.now() + '-' + Math.random().toString(36).substr(2, 6);
                store[cid] = uint8array;
                return Promise.resolve(cid);
            },
            decryptUpdate: function (cid) {
                return Promise.resolve(store[cid] || new Uint8Array(0));
            }
        };
    }
};

// Auto-detect OnlyOffice on plugin load
Q.addEventListener(document, 'DOMContentLoaded', function () {
    // Load modes from config
    var configModes = Q.getObject('Editors.modes', Q.config);
    if (configModes) {
        if (Array.isArray(configModes)) {
            Editors.modes = configModes;
        } else {
            Editors.modes = Object.keys(configModes).filter(function (k) {
                return configModes[k];
            });
        }
    }
    // Detect OnlyOffice (no untrusted code loaded)
    Editors.detectOnlyOffice();
});

})(Q, Q.jQuery);
