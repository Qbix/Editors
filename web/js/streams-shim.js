/**
 * streams-shim.js
 *
 * Bridge between OnlyOffice sdkjs (forked) and Qbix Streams.
 * Replaces the Document Server's WebSocket collaboration layer.
 *
 * How it works:
 * 1. sdkjs opens a WebSocket to what it thinks is the Document Server.
 * 2. This shim intercepts the WebSocket constructor and returns a mock.
 * 3. Editing operations from sdkjs go to Streams as typed messages.
 * 4. Streams messages from other users arrive as mock WebSocket events.
 *
 * The Document Server protocol uses JSON messages with a "type" field.
 * Key message types we handle:
 *   auth        → join the document stream
 *   isSaveLock  → checkpoint lock query
 *   getLock     → element lock request
 *   getMessages → fetch pending operations
 *   saveChanges → post editing operations
 *   cursor      → cursor position update
 *   disconnect  → leave the stream
 *
 * Streams message types we post:
 *   Editors/operation       → editing change
 *   Editors/cursor          → cursor position
 *   Editors/lock            → element lock
 *   Editors/unlock          → element unlock
 *   Editors/checkpoint      → full document snapshot
 *   Editors/checkpoint-lock → prevent concurrent checkpoints
 *
 * Requires: Q.Streams (Qbix Streams plugin)
 *
 * @module StreamsShim
 */

(function (global) {
    'use strict';

    var CHECKPOINT_INTERVAL = 100; // Create checkpoint every N patches
    var CHECKPOINT_TIMEOUT  = 30000; // Timeout for checkpoint creation

    // ── Message type constants ──────────────────────────────────────────────

    var MSG = {
        // Streams message types
        OPERATION:       'Editors/operation',
        CURSOR:          'Editors/cursor',
        LOCK:            'Editors/lock',
        UNLOCK:          'Editors/unlock',
        CHECKPOINT:      'Editors/checkpoint',
        CHECKPOINT_LOCK: 'Editors/checkpoint-lock',
        JOIN:            'Editors/join',
        LEAVE:           'Editors/leave',
    };

    // ── StreamsShim ─────────────────────────────────────────────────────────

    /**
     * Create a Streams-backed collaboration shim.
     *
     * @param {Object} opts
     * @param {string} opts.streamName  - Streams stream name (e.g. "Editors/doc/meeting-notes")
     * @param {string} opts.publisherId - Streams publisher ID
     * @param {Object} opts.Q           - Qbix Q object (must have Q.Streams)
     * @param {string} opts.userId      - Current user ID
     * @param {string} opts.userName    - Current user display name
     * @param {Function} [opts.onLog]   - Log callback
     * @returns {Object} Shim instance
     */
    function create(opts) {
        if (!opts || !opts.Q || !opts.Q.Streams) {
            throw new Error('StreamsShim: Q.Streams required');
        }

        var Q           = opts.Q;
        var streamName  = opts.streamName;
        var publisherId = opts.publisherId;
        var userId      = opts.userId;
        var userName    = opts.userName;
        var log         = opts.onLog || function () {};

        var _stream      = null;  // Streams.Stream instance
        var _mockWs      = null;  // The mock WebSocket we give to sdkjs
        var _patchCount  = 0;     // Patches since last checkpoint
        var _userIndex   = 1;     // Integer user ID for OnlyOffice
        var _userMap     = {};    // participantId → integer user ID
        var _locks       = {};    // lockId → { owner, element }
        var _connected   = false;
        var _lastOrdinal = 0;

        // ── Mock WebSocket ──────────────────────────────────────────────

        /**
         * Mock WebSocket that speaks the Document Server protocol.
         * sdkjs calls new WebSocket(url) — we intercept and return this.
         */
        function MockWebSocket(url) {
            this.url = url;
            this.readyState = 0; // CONNECTING
            this.onopen = null;
            this.onmessage = null;
            this.onclose = null;
            this.onerror = null;
            this._queue = [];

            var self = this;

            // Connect to Streams
            _connectToStream(function () {
                self.readyState = 1; // OPEN
                if (self.onopen) self.onopen({ type: 'open' });

                // Flush queued messages
                self._queue.forEach(function (msg) {
                    _handleOutgoing(msg);
                });
                self._queue = [];
            });
        }

        MockWebSocket.prototype.send = function (data) {
            if (this.readyState !== 1) {
                this._queue.push(data);
                return;
            }
            _handleOutgoing(data);
        };

        MockWebSocket.prototype.close = function () {
            this.readyState = 2; // CLOSING
            _disconnect();
            this.readyState = 3; // CLOSED
            if (this.onclose) this.onclose({ type: 'close', code: 1000 });
        };

        // ── Streams connection ──────────────────────────────────────────

        function _connectToStream(callback) {
            Q.Streams.Stream.join(publisherId, streamName, function (err, stream) {
                if (err) {
                    log('error', 'Failed to join stream: ' + err);
                    return;
                }
                _stream = stream;
                _connected = true;

                // Subscribe to messages
                stream.onMessage(MSG.OPERATION).set(function (msg) {
                    if (msg.byUserId === userId) return; // Skip own messages
                    _deliverToEditor({
                        type: 'saveChanges',
                        changes: JSON.parse(msg.content),
                        time: msg.sentTime,
                        user: _getUserIndex(msg.byUserId),
                        useridoriginal: msg.byUserId,
                    });
                });

                stream.onMessage(MSG.CURSOR).set(function (msg) {
                    if (msg.byUserId === userId) return;
                    _deliverToEditor({
                        type: 'cursor',
                        cursor: JSON.parse(msg.content),
                        user: _getUserIndex(msg.byUserId),
                        useridoriginal: msg.byUserId,
                    });
                });

                stream.onMessage(MSG.LOCK).set(function (msg) {
                    var data = JSON.parse(msg.content);
                    _locks[data.lockId] = { owner: msg.byUserId, element: data.element };
                    _deliverToEditor({
                        type: 'getLock',
                        locks: _locksArray(),
                    });
                });

                stream.onMessage(MSG.UNLOCK).set(function (msg) {
                    var data = JSON.parse(msg.content);
                    delete _locks[data.lockId];
                    _deliverToEditor({
                        type: 'releaseLock',
                        locks: _locksArray(),
                    });
                });

                stream.onMessage(MSG.JOIN).set(function (msg) {
                    if (msg.byUserId === userId) return;
                    var data = JSON.parse(msg.content);
                    _getUserIndex(msg.byUserId); // Register user
                    log('info', data.userName + ' joined');
                });

                stream.onMessage(MSG.LEAVE).set(function (msg) {
                    if (msg.byUserId === userId) return;
                    // Clear locks held by departing user
                    Object.keys(_locks).forEach(function (lockId) {
                        if (_locks[lockId].owner === msg.byUserId) {
                            delete _locks[lockId];
                        }
                    });
                    log('info', 'User left: ' + msg.byUserId);
                });

                // Announce join
                Q.Streams.Message.post(publisherId, streamName, {
                    type: MSG.JOIN,
                    content: JSON.stringify({ userId: userId, userName: userName }),
                });

                log('ok', 'Connected to stream: ' + streamName);
                callback();
            });
        }

        function _disconnect() {
            if (!_connected) return;
            _connected = false;

            // Announce leave
            if (_stream) {
                Q.Streams.Message.post(publisherId, streamName, {
                    type: MSG.LEAVE,
                    content: JSON.stringify({ userId: userId }),
                });
                _stream.leave();
            }
            _stream = null;
        }

        // ── Outgoing: editor → Streams ──────────────────────────────────

        function _handleOutgoing(rawData) {
            var msg;
            try {
                msg = JSON.parse(rawData);
            } catch (e) {
                log('warn', 'Non-JSON message from editor: ' + rawData);
                return;
            }

            switch (msg.type) {
                case 'auth':
                    _handleAuth(msg);
                    break;
                case 'saveChanges':
                    _handleSaveChanges(msg);
                    break;
                case 'cursor':
                    _handleCursor(msg);
                    break;
                case 'getLock':
                    _handleGetLock(msg);
                    break;
                case 'isSaveLock':
                    _handleIsSaveLock(msg);
                    break;
                case 'getMessages':
                    // No pending messages — we deliver in real-time
                    _deliverToEditor({ type: 'message', messages: [] });
                    break;
                default:
                    log('warn', 'Unhandled editor message type: ' + msg.type);
            }
        }

        function _handleAuth(msg) {
            // Editor is authenticating — respond with auth success
            _userMap[userId] = _userIndex;
            _deliverToEditor({
                type: 'auth',
                result: 1,
                sessionId: 'streams-' + userId,
                user: {
                    id: _userIndex,
                    idOriginal: userId,
                    username: userName,
                    indexUser: _userIndex,
                },
                // Send current locks
                locks: _locksArray(),
                // Changes since last checkpoint — empty on initial load
                changes: [],
            });
        }

        function _handleSaveChanges(msg) {
            if (!msg.changes || !msg.changes.length) return;

            // Post changes as Streams message
            Q.Streams.Message.post(publisherId, streamName, {
                type: MSG.OPERATION,
                content: JSON.stringify(msg.changes),
            });

            _patchCount += msg.changes.length;

            // Checkpoint if threshold reached
            if (_patchCount >= CHECKPOINT_INTERVAL) {
                _createCheckpoint();
            }

            // Acknowledge the save
            _deliverToEditor({
                type: 'saveChanges',
                changes: msg.changes,
                time: Date.now(),
                user: _userIndex,
                useridoriginal: userId,
            });
        }

        function _handleCursor(msg) {
            Q.Streams.Message.post(publisherId, streamName, {
                type: MSG.CURSOR,
                content: JSON.stringify(msg.cursor),
            });
        }

        function _handleGetLock(msg) {
            var lockId = 'lock-' + userId + '-' + Date.now();
            Q.Streams.Message.post(publisherId, streamName, {
                type: MSG.LOCK,
                content: JSON.stringify({
                    lockId: lockId,
                    element: msg.block,
                }),
            });

            _locks[lockId] = { owner: userId, element: msg.block };
            _deliverToEditor({
                type: 'getLock',
                locks: _locksArray(),
            });
        }

        function _handleIsSaveLock(msg) {
            // Always allow saves — we don't have a Document Server bottleneck
            _deliverToEditor({
                type: 'saveLock',
                saveLock: false,
            });
        }

        // ── Incoming: Streams → editor ──────────────────────────────────

        function _deliverToEditor(msg) {
            if (!_mockWs || _mockWs.readyState !== 1) return;
            var data = JSON.stringify(msg);
            if (_mockWs.onmessage) {
                _mockWs.onmessage({ data: data, type: 'message' });
            }
        }

        // ── Checkpoint ──────────────────────────────────────────────────

        function _createCheckpoint() {
            // TODO: Serialize the full document state from the editor
            // and save as a Streams file attachment or Drop.
            // For now, just reset the counter.
            _patchCount = 0;
            log('info', 'Checkpoint created (stub)');
        }

        // ── User management ─────────────────────────────────────────────

        function _getUserIndex(participantId) {
            if (!_userMap[participantId]) {
                _userIndex++;
                _userMap[participantId] = _userIndex;
            }
            return _userMap[participantId];
        }

        function _locksArray() {
            return Object.keys(_locks).map(function (lockId) {
                return {
                    block: _locks[lockId].element,
                    user: _getUserIndex(_locks[lockId].owner),
                    time: Date.now(),
                };
            });
        }

        // ── WebSocket interception ──────────────────────────────────────

        var _originalWebSocket = global.WebSocket;

        /**
         * Install the WebSocket interceptor.
         * Any WebSocket connection matching the doc server URL pattern
         * gets redirected to our mock.
         */
        function install(urlPattern) {
            var pattern = urlPattern || /doc[s]?server|document.*server/i;

            global.WebSocket = function (url, protocols) {
                if (pattern.test(url)) {
                    log('info', 'Intercepted WebSocket to: ' + url);
                    _mockWs = new MockWebSocket(url);
                    return _mockWs;
                }
                // Not a doc server URL — pass through to real WebSocket
                return new _originalWebSocket(url, protocols);
            };
            // Preserve WebSocket constants
            global.WebSocket.CONNECTING = 0;
            global.WebSocket.OPEN = 1;
            global.WebSocket.CLOSING = 2;
            global.WebSocket.CLOSED = 3;
        }

        /**
         * Uninstall the interceptor — restore the original WebSocket.
         */
        function uninstall() {
            global.WebSocket = _originalWebSocket;
        }

        // ── Public API ──────────────────────────────────────────────────

        return {
            install:    install,
            uninstall:  uninstall,
            disconnect: _disconnect,
            isConnected: function () { return _connected; },
            getPatchCount: function () { return _patchCount; },
        };
    }

    // ── Export ───────────────────────────────────────────────────────────────

    global.StreamsShim = { create: create };

})(typeof window !== 'undefined' ? window : global);
