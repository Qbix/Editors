'use strict';
/**
 * Mock Streams server for E2E testing.
 *
 * A minimal WebSocket relay that simulates Qbix Streams:
 * - Clients connect to ws://localhost:PORT
 * - Messages are JSON with { type, content, byUserId }
 * - Server assigns ordinals and broadcasts to all other clients
 * - Tracks participants (join/leave)
 *
 * Also serves the Editors web directory over HTTP.
 */

var http = require('http');
var fs   = require('fs');
var path = require('path');
var crypto = require('crypto');

var WEB_ROOT = path.join(__dirname, '..', 'web');
var MIME = {
    '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
    '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
    '.eot': 'application/vnd.ms-fontobject', '.gif': 'image/gif',
};

var _ordinal = 0;
var _clients = new Map(); // ws → { userId, stream }
var _streams = {};        // streamName → [messages]

function createServer(port) {
    var httpServer = http.createServer(function (req, res) {
        var url = req.url.split('?')[0];
        if (url === '/') url = '/views/collab.html';
        var fp = path.join(WEB_ROOT, url);
        try {
            if (!fs.existsSync(fp)) {
                res.writeHead(404);
                res.end('Not found');
                return;
            }
            var ext = path.extname(fp);
            res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
            fs.createReadStream(fp).pipe(res);
        } catch (e) {
            res.writeHead(500);
            res.end(e.message);
        }
    });

    // Manual WebSocket upgrade (no ws dependency needed)
    httpServer.on('upgrade', function (req, socket, head) {
        var key = req.headers['sec-websocket-key'];
        if (!key) { socket.destroy(); return; }

        var accept = crypto.createHash('sha1')
            .update(key + '258EAFA5-E914-47DA-95CA-5AB5AE163DFC')
            .digest('base64');

        socket.write(
            'HTTP/1.1 101 Switching Protocols\r\n' +
            'Upgrade: websocket\r\n' +
            'Connection: Upgrade\r\n' +
            'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n'
        );

        var client = { socket: socket, userId: null, stream: null };
        _clients.set(socket, client);

        socket.on('data', function (data) {
            // Decode WebSocket frame
            var frames = decodeFrames(data);
            frames.forEach(function (payload) {
                try {
                    var msg = JSON.parse(payload);
                    handleMessage(client, msg);
                } catch (e) {}
            });
        });

        socket.on('close', function () {
            _clients.delete(socket);
        });

        socket.on('error', function () {
            _clients.delete(socket);
        });
    });

    return new Promise(function (resolve) {
        httpServer.listen(port, function () {
            resolve(httpServer);
        });
    });
}

function handleMessage(client, msg) {
    // Simple relay protocol:
    // { action: 'join', stream: 'name', userId: 'id' }
    // { action: 'message', stream: 'name', type: 'Editors/operation', content: '...' }
    // { action: 'leave', stream: 'name' }

    if (msg.action === 'join') {
        client.userId = msg.userId;
        client.stream = msg.stream;
        if (!_streams[msg.stream]) _streams[msg.stream] = [];

        // Send existing messages (history replay)
        _streams[msg.stream].forEach(function (m) {
            sendToClient(client, m);
        });

        // Broadcast join
        broadcast(client.stream, {
            type: 'Editors/join',
            ordinal: ++_ordinal,
            byUserId: client.userId,
            content: JSON.stringify({ userId: client.userId }),
            sentTime: Date.now(),
        }, client);
        return;
    }

    if (msg.action === 'message' && client.stream) {
        var relay = {
            type: msg.type,
            ordinal: ++_ordinal,
            byUserId: client.userId,
            content: msg.content,
            sentTime: Date.now(),
        };
        _streams[client.stream].push(relay);
        broadcast(client.stream, relay, null); // include sender
        return;
    }

    if (msg.action === 'leave') {
        broadcast(client.stream, {
            type: 'Editors/leave',
            ordinal: ++_ordinal,
            byUserId: client.userId,
            content: JSON.stringify({ userId: client.userId }),
            sentTime: Date.now(),
        }, client);
        client.stream = null;
        return;
    }
}

function broadcast(stream, msg, exclude) {
    var data = JSON.stringify(msg);
    _clients.forEach(function (client) {
        if (client.stream === stream && client !== exclude) {
            sendToClient(client, msg);
        }
    });
}

function sendToClient(client, msg) {
    try {
        var data = JSON.stringify(msg);
        var frame = encodeFrame(data);
        client.socket.write(frame);
    } catch (e) {}
}

// ── WebSocket frame encoding/decoding ───────────────────────────────────────

function decodeFrames(data) {
    var results = [];
    var offset = 0;
    while (offset < data.length) {
        if (data.length - offset < 2) break;
        var byte1 = data[offset];
        var byte2 = data[offset + 1];
        var masked = !!(byte2 & 0x80);
        var len = byte2 & 0x7f;
        offset += 2;

        if (len === 126) {
            if (data.length - offset < 2) break;
            len = data.readUInt16BE(offset);
            offset += 2;
        } else if (len === 127) {
            if (data.length - offset < 8) break;
            len = data.readUInt32BE(offset + 4); // ignore high 32 bits
            offset += 8;
        }

        var maskKey = null;
        if (masked) {
            if (data.length - offset < 4) break;
            maskKey = data.slice(offset, offset + 4);
            offset += 4;
        }

        if (data.length - offset < len) break;
        var payload = data.slice(offset, offset + len);
        offset += len;

        if (maskKey) {
            for (var i = 0; i < payload.length; i++) {
                payload[i] ^= maskKey[i % 4];
            }
        }

        var opcode = byte1 & 0x0f;
        if (opcode === 1) { // text frame
            results.push(payload.toString('utf8'));
        }
        // opcode 8 = close, 9 = ping, 10 = pong — ignore for now
    }
    return results;
}

function encodeFrame(str) {
    var payload = Buffer.from(str, 'utf8');
    var header;
    if (payload.length < 126) {
        header = Buffer.alloc(2);
        header[0] = 0x81; // FIN + text
        header[1] = payload.length;
    } else if (payload.length < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x81;
        header[1] = 126;
        header.writeUInt16BE(payload.length, 2);
    } else {
        header = Buffer.alloc(10);
        header[0] = 0x81;
        header[1] = 127;
        header.writeUInt32BE(0, 2);
        header.writeUInt32BE(payload.length, 6);
    }
    return Buffer.concat([header, payload]);
}

module.exports = { createServer: createServer };

// Run standalone
if (require.main === module) {
    var port = parseInt(process.argv[2]) || 9900;
    createServer(port).then(function () {
        console.log('Mock Streams server on http://localhost:' + port);
        console.log('WebSocket on ws://localhost:' + port);
    });
}
