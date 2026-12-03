(function (Q, $) {

/**
 * @module Editors
 */

/**
 * File toolbar for Editors — import, export, save, and drag-and-drop.
 *
 * Place this tool above or beside an Editors/document tool. It provides:
 *   - Open button (file picker for supported formats)
 *   - Export dropdown (docx/xlsx/pptx/pdf/odt/csv/etc.)
 *   - Save to Stream button (when a Streams/file is associated)
 *   - Drag-and-drop zone on the editor
 *   - Integration with Streams/fileManager for browsing
 *
 * @class Editors fileToolbar
 * @constructor
 * @param {Object} [options]
 *   @param {String|Element} [options.documentTool]  Selector or element of the
 *     Editors/document tool this toolbar controls. Default: next sibling.
 *   @param {String}  [options.type='docs']          docs/sheets/slides/markdown
 *   @param {Object}  [options.streamInfo]           { publisherId, streamName } for save
 *   @param {Boolean} [options.showFileManager]      Show a "Browse" button that opens Streams/fileManager
 *   @param {Q.Event} [options.onImport]             Fired after a file is imported
 *   @param {Q.Event} [options.onExport]             Fired after export completes
 *   @param {Q.Event} [options.onSave]               Fired after save to stream
 */
Q.Tool.define('Editors/fileToolbar', function (options) {
    var tool  = this;
    var state = tool.state;

    tool.text.fileToolbar = Q.extend({
        Open:         'Open',
        Export:       'Export',
        Save:         'Save',
        Browse:       'Browse',
        DragHint:     'Drop a file here to open it',
        Importing:    'Importing…',
        Exporting:    'Exporting…',
        Saving:       'Saving…',
        Saved:        'Saved',
        ExportAs:     'Export as',
        OpenFile:     'Open file',
        UnsupportedFormat: 'Unsupported file format',
    }, tool.text.fileToolbar || {});

    tool.refresh();
},

{
    documentTool: null,
    type:         'docs',
    streamInfo:   null,
    showFileManager: false,

    onImport:     new Q.Event(),
    onExport:     new Q.Event(),
    onSave:       new Q.Event()
},

{
    refresh: function () {
        var tool  = this;
        var state = tool.state;
        var text  = tool.text.fileToolbar;
        var $te   = $(tool.element);

        $te.addClass('Editors-fileToolbar');

        // ── Import formats by type ─────────────────────────────────
        var importAccept = {
            docs:     '.docx,.doc,.odt,.rtf,.txt,.html,.epub,.pdf',
            sheets:   '.xlsx,.xls,.ods,.csv,.tsv',
            slides:   '.pptx,.ppt,.odp,.pdf',
            markdown: '.md,.txt,.html'
        }[state.type] || '.docx,.xlsx,.pptx,.pdf';

        var exportFormats = {
            docs:   [
                { ext: 'docx', label: 'Word (.docx)' },
                { ext: 'pdf',  label: 'PDF' },
                { ext: 'odt',  label: 'OpenDocument (.odt)' },
                { ext: 'rtf',  label: 'Rich Text (.rtf)' },
                { ext: 'txt',  label: 'Plain Text (.txt)' },
                { ext: 'html', label: 'HTML' },
                { ext: 'epub', label: 'EPUB' },
            ],
            sheets: [
                { ext: 'xlsx', label: 'Excel (.xlsx)' },
                { ext: 'pdf',  label: 'PDF' },
                { ext: 'ods',  label: 'OpenDocument (.ods)' },
                { ext: 'csv',  label: 'CSV' },
            ],
            slides: [
                { ext: 'pptx', label: 'PowerPoint (.pptx)' },
                { ext: 'pdf',  label: 'PDF' },
                { ext: 'odp',  label: 'OpenDocument (.odp)' },
            ],
            markdown: [
                { ext: 'md',   label: 'Markdown (.md)' },
                { ext: 'html', label: 'HTML' },
                { ext: 'txt',  label: 'Plain Text (.txt)' },
            ]
        }[state.type] || [];

        // ── Build HTML ─────────────────────────────────────────────
        var html = '<div class="Editors-fileToolbar-buttons">';

        // Open button
        html += '<label class="Editors-fileToolbar-btn Editors-fileToolbar-open">'
            + '<input type="file" accept="' + importAccept + '" style="display:none" />'
            + '<span>' + text.Open + '</span>'
            + '</label>';

        // Browse (Streams/fileManager)
        if (state.showFileManager) {
            html += '<button class="Editors-fileToolbar-btn Editors-fileToolbar-browse">'
                + text.Browse + '</button>';
        }

        // Save button (when stream is associated)
        html += '<button class="Editors-fileToolbar-btn Editors-fileToolbar-save" style="display:none">'
            + text.Save + '</button>';

        // Export dropdown
        html += '<div class="Editors-fileToolbar-export-wrap">'
            + '<button class="Editors-fileToolbar-btn Editors-fileToolbar-export">'
            + text.Export + ' ▾</button>'
            + '<div class="Editors-fileToolbar-export-menu" style="display:none">';
        exportFormats.forEach(function (f) {
            html += '<div class="Editors-fileToolbar-export-item" data-format="' + f.ext + '">'
                + f.label + '</div>';
        });
        html += '</div></div>';

        // Status
        html += '<span class="Editors-fileToolbar-status"></span>';
        html += '</div>';

        $te.html(html);

        // ── Wire events ────────────────────────────────────────────

        // File input (Open)
        var $fileInput = $te.find('input[type=file]');
        $fileInput.on('change', function () {
            var file = this.files && this.files[0];
            if (file) tool._handleImport(file);
            this.value = ''; // reset for re-selection
        });

        // Export toggle
        var $exportBtn = $te.find('.Editors-fileToolbar-export');
        var $exportMenu = $te.find('.Editors-fileToolbar-export-menu');
        $exportBtn.on(Q.Pointer.fastclick, function (e) {
            e.stopPropagation();
            $exportMenu.toggle();
        });
        $(document).on(Q.Pointer.fastclick + '.Editors-fileToolbar', function () {
            $exportMenu.hide();
        });

        // Export item click
        $te.find('.Editors-fileToolbar-export-item').on(Q.Pointer.fastclick, function () {
            var format = $(this).attr('data-format');
            $exportMenu.hide();
            tool._handleExport(format);
        });

        // Save button
        $te.find('.Editors-fileToolbar-save').on(Q.Pointer.fastclick, function () {
            tool._handleSave();
        });

        // Browse button
        $te.find('.Editors-fileToolbar-browse').on(Q.Pointer.fastclick, function () {
            tool._openFileManager();
        });

        // ── Drag and drop on the document tool ─────────────────────
        tool._setupDragDrop();
    },

    /**
     * Get the associated Editors/document tool.
     * @method _getDocTool
     * @private
     */
    _getDocTool: function () {
        var state = this.state;
        var el;
        if (state.documentTool) {
            el = typeof state.documentTool === 'string'
                ? document.querySelector(state.documentTool)
                : state.documentTool;
        } else {
            // Default: next sibling element
            el = this.element.nextElementSibling;
        }
        return el ? Q.Tool.from(el, 'Editors/document') : null;
    },

    /**
     * @method _setStatus
     * @private
     */
    _setStatus: function (msg, duration) {
        var $status = $(this.element).find('.Editors-fileToolbar-status');
        $status.text(msg);
        if (duration) {
            setTimeout(function () { $status.text(''); }, duration);
        }
    },

    /**
     * @method _handleImport
     * @private
     */
    _handleImport: function (file) {
        var tool = this;
        var state = tool.state;
        var text = tool.text.fileToolbar;
        var docTool = tool._getDocTool();

        if (!docTool) {
            console.warn('[Editors/fileToolbar] No document tool found');
            return;
        }

        tool._setStatus(text.Importing);

        docTool.importFile(file, state.streamInfo).then(function () {
            tool._setStatus('', 0);
            // Show save button if stream is associated
            if (state.streamInfo) {
                $(tool.element).find('.Editors-fileToolbar-save').show();
            }
            Q.handle(state.onImport, tool, [file]);
        }).catch(function (err) {
            tool._setStatus(err.message, 5000);
            console.error('[Editors/fileToolbar] Import error:', err);
        });
    },

    /**
     * @method _handleExport
     * @private
     */
    _handleExport: function (format) {
        var tool = this;
        var text = tool.text.fileToolbar;
        var docTool = tool._getDocTool();

        if (!docTool) return;

        tool._setStatus(text.Exporting);

        docTool.exportAs(format).then(function (result) {
            tool._setStatus('', 0);
            // Trigger browser download
            var blob = new Blob([result.buffer]);
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url;
            a.download = result.fileName || ('document.' + format);
            document.body.appendChild(a);
            a.click();
            setTimeout(function () {
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            }, 100);
            Q.handle(tool.state.onExport, tool, [result]);
        }).catch(function (err) {
            tool._setStatus(err.message, 5000);
            console.error('[Editors/fileToolbar] Export error:', err);
        });
    },

    /**
     * @method _handleSave
     * @private
     */
    _handleSave: function () {
        var tool = this;
        var text = tool.text.fileToolbar;
        var docTool = tool._getDocTool();

        if (!docTool) return;

        tool._setStatus(text.Saving);

        docTool.saveToStream().then(function (result) {
            tool._setStatus(text.Saved, 3000);
            Q.handle(tool.state.onSave, tool, [result]);
        }).catch(function (err) {
            tool._setStatus(err.message, 5000);
        });
    },

    /**
     * @method _setupDragDrop
     * @private
     */
    _setupDragDrop: function () {
        var tool = this;
        var text = tool.text.fileToolbar;
        var docTool = tool._getDocTool();
        if (!docTool) {
            // Retry after activation
            setTimeout(function () { tool._setupDragDrop(); }, 500);
            return;
        }

        var el = docTool.element;
        var $el = $(el);
        var $overlay = null;

        $el.on('dragover.Editors-fileToolbar', function (e) {
            e.preventDefault();
            e.originalEvent.dataTransfer.dropEffect = 'copy';
            if (!$overlay) {
                $overlay = $('<div class="Editors-fileToolbar-dropzone">'
                    + '<div class="Editors-fileToolbar-dropzone-inner">'
                    + text.DragHint + '</div></div>');
                $el.append($overlay);
            }
            $overlay.show();
        });

        $el.on('dragleave.Editors-fileToolbar', function (e) {
            if ($overlay && !el.contains(e.relatedTarget)) {
                $overlay.hide();
            }
        });

        $el.on('drop.Editors-fileToolbar', function (e) {
            e.preventDefault();
            if ($overlay) $overlay.hide();
            var files = e.originalEvent.dataTransfer.files;
            if (files && files.length > 0) {
                tool._handleImport(files[0]);
            }
        });
    },

    /**
     * Open Streams/fileManager in a dialog.
     * @method _openFileManager
     * @private
     */
    _openFileManager: function () {
        var tool = this;
        var state = tool.state;

        if (!Q.Streams || !Q.Users.loggedInUserId()) {
            console.warn('[Editors/fileToolbar] Streams/fileManager requires logged-in user');
            return;
        }

        Q.Dialogs.push({
            title: tool.text.fileToolbar.Browse,
            className: 'Editors-fileToolbar-fileManager-dialog',
            content: '<div class="Editors-fileToolbar-fileManager"></div>',
            onActivate: function (dialog) {
                var $fm = $(dialog).find('.Editors-fileToolbar-fileManager');
                $fm.tool('Streams/fileManager', {
                    filter: {
                        streamTypes: ['Streams/file']
                    },
                    onSelect: new Q.Event(function (publisherId, streamName) {
                        Q.Dialogs.pop();
                        // Fetch the file from the stream
                        Q.Streams.get(publisherId, streamName, function (err, stream) {
                            if (err) return;
                            state.streamInfo = {
                                publisherId: publisherId,
                                streamName: streamName,
                                fileType: (stream.fields.title || '').split('.').pop()
                            };
                            // Download the file content and import
                            var fileUrl = stream.fileUrl();
                            if (fileUrl) {
                                fetch(fileUrl).then(function (r) { return r.blob(); }).then(function (blob) {
                                    var file = new File([blob], stream.fields.title || 'document');
                                    tool._handleImport(file);
                                });
                            }
                        });
                    })
                }).activate();
            }
        });
    },

    teardown: function () {
        $(document).off('.Editors-fileToolbar');
        var docTool = this._getDocTool();
        if (docTool) {
            $(docTool.element).off('.Editors-fileToolbar');
        }
    }
});

})(Q, Q.jQuery);
