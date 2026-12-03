'use strict';
/**
 * DocStore.js — server-side document management for the Editors plugin.
 *
 * Wraps Yjs provider with periodic snapshots (full Y.Doc state encrypted
 * and stored in stream attributes every snapshotInterval seconds), a
 * document index stream (docs/index), and metadata sync.
 *
 * Reconnect replays only the delta since snapshot_ordinal.
 *
 * @module Editors
 * @class Editors.DocStore
 */

var Q = require('Q');
var Streams = Q.require('Streams');

var _snapshotInterval;

/**
 * Initialize the DocStore for the Editors plugin.
 * @method init
 * @static
 * @param {Object} options
 * @param {Number} [options.snapshotInterval=60] Seconds between periodic snapshots
 */
function init(options) {
    options = options || {};
    _snapshotInterval = (options.snapshotInterval || 60) * 1000;
    Q.log('Editors.DocStore: initialized, snapshot every ' + (_snapshotInterval / 1000) + 's', 'Editors');
}

/**
 * Create or open a document stream for collaborative editing.
 * @method open
 * @static
 * @param {String} publisherId
 * @param {String} streamName
 * @param {String} mode  One of: docs, sheets, markdown, slides
 * @param {Function} callback  (err, stream)
 */
function open(publisherId, streamName, mode, callback) {
    Streams.fetchOne('', publisherId, streamName, function (err, stream) {
        if (err) return callback(err);
        if (!stream) {
            // Create the stream
            Streams.create({
                publisherId: publisherId,
                name: streamName,
                type: 'Editors/' + mode,
                attributes: {
                    mode: mode,
                    snapshot_ordinal: 0
                }
            }, function (err, stream) {
                callback(err, stream);
            });
        } else {
            callback(null, stream);
        }
    });
}

module.exports = {
    init: init,
    open: open
};
