(function (Q, $) {

/**
 * @module Editors
 */

/**
 * Document editor (word processing).
 * Uses OnlyOffice by default, falls back to Univer Docs.
 *
 * Thin wrapper around Editors/document with type='docs' and
 * onlyoffice defaulting to true.
 *
 * @class Editors docs
 * @constructor
 * @param {Object} [options]
 *   @param {String}  [options.userId]       Local user identifier.
 *   @param {String}  [options.streamName]   Streams stream name for collaboration.
 *   @param {String}  [options.jetUrl]       Jet server URL.
 *   @param {String}  [options.lang]         Editor UI language. Default: browser language.
 *   @param {Boolean} [options.readOnly]     Open in view mode.
 *   @param {Boolean} [options.onlyoffice]   Use OnlyOffice. Default: true.
 *   @param {Q.Event} [options.onReady]      Fired when editor is ready.
 *   @param {Q.Event} [options.onSync]       Fired after remote sync.
 *   @param {Q.Event} [options.onError]      Fired on error.
 */
Q.Tool.define('Editors/docs', function (options) {
    var tool  = this;
    var state = tool.state;

    // Compose: activate Editors/document on this element
    Q.Tool.setUpElement(tool.element, 'Editors/document', {
        type:          'docs',
        userId:        state.userId,
        streamName:    state.streamName,
        jetUrl:        state.jetUrl,
        lang:          state.lang,
        readOnly:      state.readOnly,
        useOnlyOffice: state.onlyoffice,
        onReady:       state.onReady,
        onSync:        state.onSync,
        onError:       state.onError,
        onModeDetected: state.onModeDetected
    });
    Q.activate(tool.element);
},

{
    userId:         null,
    streamName:     null,
    jetUrl:         null,
    lang:           null,
    readOnly:       false,
    onlyoffice:     true,

    onReady:        new Q.Event(),
    onSync:         new Q.Event(),
    onError:        new Q.Event(),
    onModeDetected: new Q.Event()
},

{
    /**
     * Proxy to inner Editors/document tool.
     * @method document
     * @return {Q.Tool|null}
     */
    document: function () {
        return Q.Tool.from(this.element, 'Editors/document');
    }
});

})(Q, Q.jQuery);
