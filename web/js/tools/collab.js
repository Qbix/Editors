(function (Q, $) {

/**
 * @module Editors
 */

/**
 * Collaborative editor with mode tabs and split-pane preview.
 * Top-level tool that composes Editors/document tools into a
 * tabbed, two-pane layout with Streams-backed collaboration.
 *
 * @class Editors collab
 * @constructor
 * @param {Object} [options]
 *   @param {String}  [options.publisherId]  Publisher for Streams.
 *   @param {String}  [options.streamName]   Base stream name (modes append '/docs', '/sheets', etc.).
 *   @param {String}  [options.jetUrl]       Jet server URL. Default: Q.nodeUrl().
 *   @param {String}  [options.mode='docs']  Initial editor mode.
 *   @param {Array}   [options.modes]        Enabled modes. Default: from Editors config.
 *   @param {String}  [options.lang]         Editor UI language. Default: browser language.
 *   @param {Boolean} [options.splitPane]    Show two panes (A/B) for collab testing.
 *   @param {Object}  [options.userA]        User A identity: { id, name }.
 *   @param {Object}  [options.userB]        User B identity: { id, name }.
 *   @param {Q.Event} [options.onModeChange] Fired when the user switches tabs.
 *   @param {Q.Event} [options.onReady]      Fired when the first editor is ready.
 *   @param {Q.Event} [options.onError]      Fired on error.
 */
Q.Tool.define('Editors/collab', function (options) {
    var tool  = this;
    var state = tool.state;

    state.lang = state.lang
        || (navigator.language || 'en').split('-')[0];
    state.modes = state.modes
        || Q.getObject('Editors.modes', Q.config) || ['markdown', 'docs', 'sheets', 'slides'];
    if (typeof state.modes === 'object' && !Array.isArray(state.modes)) {
        state.modes = Object.keys(state.modes).filter(function (k) { return state.modes[k]; });
    }

    tool.text.collab = Q.extend({
        Title:          'Safecloud Suite',
        Markdown:       'Markdown',
        Docs:           'Docs',
        Sheets:         'Sheets',
        Slides:         'Slides',
        ClientA:        'Client A',
        ClientB:        'Client B',
        Connected:      'Connected',
        Disconnected:   'Disconnected',
        Connect:        'Connect',
        Disconnect:     'Disconnect',
        CreateStreams:   'Create Streams',
        Settings:       'Settings'
    }, tool.text.collab || {});

    tool.refresh();
},

/* ── default state ─────────────────────────────────────────────────── */
{
    publisherId:    null,
    streamName:     null,
    jetUrl:         null,
    mode:           'docs',
    modes:          null,
    lang:           null,
    splitPane:      false,
    userA:          { id: 'alice', name: 'Alice' },
    userB:          { id: 'bob',   name: 'Bob' },

    // internal
    _documentToolA: null,
    _documentToolB: null,
    _connected:     false,

    onModeChange:   new Q.Event(),
    onReady:        new Q.Event(),
    onError:        new Q.Event()
},

/* ── methods ───────────────────────────────────────────────────────── */
{
    /**
     * Render the tabbed layout and initialise the first editor.
     * @method refresh
     */
    refresh: function () {
        var tool  = this;
        var state = tool.state;
        var text  = tool.text.collab;

        var modeIcons = {
            markdown: '☐', docs: '📝', sheets: '📊', slides: '⊞'
        };

        // Build tab bar
        var tabsHtml = state.modes.map(function (m) {
            var label = text[m.charAt(0).toUpperCase() + m.slice(1)] || m;
            var icon  = modeIcons[m] || '';
            var cls   = m === state.mode ? ' active' : '';
            return '<button class="Editors-collab-tab' + cls + '" data-mode="' + m + '">'
                 + icon + ' ' + label + '</button>';
        }).join('');

        // Build panes
        var panesHtml = '<div class="Editors-collab-panes">'
            + '<div class="Editors-collab-pane" data-pane="a">'
            +   '<div class="Editors-collab-pane-header">'
            +     '<span>' + text.ClientA + '</span>'
            +     '<span class="Editors-collab-user">' + state.userA.name + '</span>'
            +   '</div>'
            +   '<div id="' + tool.prefix + 'editor-a" class="Editors-collab-editor"></div>'
            + '</div>';

        if (state.splitPane) {
            panesHtml += '<div class="Editors-collab-pane" data-pane="b">'
                +   '<div class="Editors-collab-pane-header">'
                +     '<span>' + text.ClientB + '</span>'
                +     '<span class="Editors-collab-user">' + state.userB.name + '</span>'
                +   '</div>'
                +   '<div id="' + tool.prefix + 'editor-b" class="Editors-collab-editor"></div>'
                + '</div>';
        }
        panesHtml += '</div>';

        $(tool.element).html(
            '<div class="Editors-collab-tabs">' + tabsHtml + '</div>'
            + panesHtml
        );

        // Tab click handler
        $(tool.element).on(Q.Pointer.fastclick, '.Editors-collab-tab', function () {
            var newMode = $(this).attr('data-mode');
            if (newMode === state.mode) return;
            tool.switchMode(newMode);
        });

        // Initial editor
        tool._activateMode(state.mode);
    },

    /**
     * Switch to a different editor mode.
     * @method switchMode
     * @param {String} mode
     */
    switchMode: function (mode) {
        var tool  = this;
        var state = tool.state;

        // Tear down current editors
        tool._teardownEditors();

        state.mode = mode;

        // Update tab active state
        $(tool.element).find('.Editors-collab-tab').each(function () {
            $(this).toggleClass('active', $(this).attr('data-mode') === mode);
        });

        tool._activateMode(mode);
        Q.handle(state.onModeChange, tool, [mode]);
    },

    /**
     * @method _activateMode
     * @private
     */
    _activateMode: function (mode) {
        var tool  = this;
        var state = tool.state;

        var editorElA = document.getElementById(tool.prefix + 'editor-a');
        if (editorElA) {
            editorElA.innerHTML = '';
            state._documentToolA = Q.Tool.setUpElement(editorElA, 'Editors/document', {
                type:   mode,
                userId: state.userA.id,
                lang:   state.lang,
                streamName: state.streamName ? state.streamName + '/' + mode : null,
                jetUrl: state.jetUrl,
                onReady: new Q.Event(function () {
                    Q.handle(state.onReady, tool, [mode, 'a']);
                })
            });
            Q.activate(editorElA);
        }

        if (state.splitPane) {
            var editorElB = document.getElementById(tool.prefix + 'editor-b');
            if (editorElB) {
                editorElB.innerHTML = '';
                state._documentToolB = Q.Tool.setUpElement(editorElB, 'Editors/document', {
                    type:   mode,
                    userId: state.userB.id,
                    lang:   state.lang,
                    streamName: state.streamName ? state.streamName + '/' + mode : null,
                    jetUrl: state.jetUrl
                });
                Q.activate(editorElB);
            }
        }
    },

    /**
     * @method _teardownEditors
     * @private
     */
    _teardownEditors: function () {
        var state = this.state;
        if (state._documentToolA) {
            var toolA = Q.Tool.from(state._documentToolA);
            if (toolA) toolA.teardown();
            state._documentToolA = null;
        }
        if (state._documentToolB) {
            var toolB = Q.Tool.from(state._documentToolB);
            if (toolB) toolB.teardown();
            state._documentToolB = null;
        }
    },

    /**
     * Connect both panes to a Streams collaboration session.
     * @method connect
     * @param {Object} opts
     *   @param {String}   opts.jetUrl
     *   @param {String}   opts.publisherId
     *   @param {Function} opts.encryptUpdate
     *   @param {Function} opts.decryptUpdate
     */
    connect: function (opts) {
        var tool  = this;
        var state = tool.state;

        var streamOpts = {
            jetUrl:        opts.jetUrl || state.jetUrl,
            publisherId:   opts.publisherId || state.publisherId,
            streamName:    (state.streamName || 'docs') + '/' + state.mode,
            encryptUpdate: opts.encryptUpdate,
            decryptUpdate: opts.decryptUpdate
        };

        // Connect pane A
        var toolA = Q.Tool.from(
            document.getElementById(tool.prefix + 'editor-a'),
            'Editors/document'
        );
        if (toolA) toolA.connectStream(streamOpts);

        // Connect pane B (if split)
        if (state.splitPane) {
            var toolB = Q.Tool.from(
                document.getElementById(tool.prefix + 'editor-b'),
                'Editors/document'
            );
            if (toolB) {
                streamOpts.userId = state.userB.id;
                toolB.connectStream(streamOpts);
            }
        }

        state._connected = true;
    },

    /**
     * Disconnect collaboration.
     * @method disconnect
     */
    disconnect: function () {
        var tool  = this;
        var state = tool.state;

        ['editor-a', 'editor-b'].forEach(function (id) {
            var el = document.getElementById(tool.prefix + id);
            if (!el) return;
            var t = Q.Tool.from(el, 'Editors/document');
            if (t && t.state._provider) {
                try { t.state._provider.disconnect(); } catch (e) {}
            }
        });

        state._connected = false;
    },

    /**
     * Clean up everything.
     * @method teardown
     */
    teardown: function () {
        this.disconnect();
        this._teardownEditors();
    }
});

})(Q, Q.jQuery);
