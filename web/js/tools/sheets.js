(function (Q, $) {

/**
 * @module Editors
 */

/**
 * Spreadsheet editor.
 * Uses OnlyOffice by default, falls back to Univer Sheets.
 *
 * Thin wrapper around Editors/document with type='sheets' and
 * onlyoffice defaulting to true.
 *
 * @class Editors sheets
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
Q.Tool.define('Editors/sheets', function (options) {
    var tool  = this;
    var state = tool.state;

    Q.Tool.setUpElement(tool.element, 'Editors/document', {
        type:          'sheets',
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
    document: function () {
        return Q.Tool.from(this.element, 'Editors/document');
    }
});

})(Q, Q.jQuery);
