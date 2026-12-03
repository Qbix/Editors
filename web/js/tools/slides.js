(function (Q, $) {

/**
 * @module Editors
 */

/**
 * Presentation/slide editor.
 * Uses OnlyOffice by default, falls back to Fabric.js canvas.
 *
 * NOTE: For richer presentations with build-in animations, card types
 * (stat, quote, comparison, profile, article, glossary), and
 * real-time slide control via Streams ephemerals, consider using
 * Media/presentation and Media/slide from the Qbix Media plugin
 * instead. This tool is for WYSIWYG PowerPoint-style editing;
 * Media/presentation is for live presentation delivery.
 *
 * @class Editors slides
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
Q.Tool.define('Editors/slides', function (options) {
    var tool  = this;
    var state = tool.state;

    Q.Tool.setUpElement(tool.element, 'Editors/document', {
        type:          'slides',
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
