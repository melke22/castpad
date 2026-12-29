import { createHash } from 'node:crypto';
import { networkInterfaces } from 'node:os';

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
const ROOM_RE = /^[A-Z0-9]{4,12}$/;

export function normalizeRoom(raw) {
  const code = String(raw ?? '').trim().toUpperCase();
  return ROOM_RE.test(code) ? code : null;
}

export function encodeFrame(payload, opcode = 0x1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const len = data.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, data]);
}

/** Decode all complete RFC 6455 frames currently in `buffer`, returning remaining bytes. */
export function decodeFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const b0 = buffer[offset];
    const b1 = buffer[offset + 1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let headerLen = 2;

    if (payloadLen === 126) {
      if (buffer.length - offset < 4) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (payloadLen === 127) {
      if (buffer.length - offset < 10) break;
      const bigLen = buffer.readBigUInt64BE(offset + 2);
      if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
        return { error: 'payload_too_large', frames, rest: Buffer.alloc(0) };
      }
      payloadLen = Number(bigLen);
      headerLen = 10;
    }
    if (payloadLen > MAX_PAYLOAD_BYTES) {
      return { error: 'payload_too_large', frames, rest: Buffer.alloc(0) };
    }

    const maskLen = masked ? 4 : 0;
    const totalLen = headerLen + maskLen + payloadLen;
    if (buffer.length - offset < totalLen) break;

    const payloadStart = offset + headerLen + maskLen;
    const payload = Buffer.from(buffer.subarray(payloadStart, payloadStart + payloadLen));
    if (masked) {
      const maskStart = offset + headerLen;
      for (let i = 0; i < payload.length; i++) {
        payload[i] ^= buffer[maskStart + (i & 3)];
      }
    }
    frames.push({ fin, opcode, payload });
    offset += totalLen;
  }
  return { error: null, frames, rest: buffer.subarray(offset) };
}

export function getLanAddresses() {
  const out = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) out.push(entry.address);
    }
  }
  // Prefer common private LAN ranges first.
  return out.sort((a, b) => {
    const score = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3);
    return score(a) - score(b);
  });
}

function createRoomHub() {
  /** @type {Map<string, Set<{ socket: any, role: string }>>} */
  const rooms = new Map();

  const broadcast = (room, message, exceptSocket = null) => {
    const members = rooms.get(room);
    if (!members) return;
    const frame = encodeFrame(JSON.stringify(message));
    for (const client of members) {
      if (client.socket === exceptSocket || client.socket.destroyed) continue;
      client.socket.write(frame);
    }
  };

  const broadcastPeers = (room) => {
    const members = rooms.get(room);
    if (!members) return;
    let pads = 0;
    let viewers = 0;
    for (const m of members) {
      if (m.role === 'pad') pads++;
      else viewers++;
    }
    broadcast(room, { type: 'peers', count: members.size, pads, viewers });
  };

  const join = (room, role, socket) => {
    let members = rooms.get(room);
    if (!members) {
      members = new Set();
      rooms.set(room, members);
    }
    const client = { socket, role };
    members.add(client);
    broadcastPeers(room);
    return () => {
      members.delete(client);
      if (members.size === 0) rooms.delete(room);
      else broadcastPeers(room);
    };
  };

  const relayText = (room, rawText, fromSocket) => {
    let msg;
    try {
      msg = JSON.parse(rawText);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
    if (msg.type === 'ping') {
      if (!fromSocket.destroyed) fromSocket.write(encodeFrame(JSON.stringify({ type: 'pong' })));
      return;
    }
    const members = rooms.get(room);
    if (!members) return;
    const frame = encodeFrame(JSON.stringify(msg));
    for (const client of members) {
      if (client.socket === fromSocket || client.socket.destroyed) continue;
      client.socket.write(frame);
    }
  };

  return { join, relayText };
}

export function attachUpgradeRelay(httpServer) {
  if (!httpServer || httpServer.__pinchPaintRelayAttached) return;
  httpServer.__pinchPaintRelayAttached = true;

  const hub = createRoomHub();
  const sockets = new Set();
  const pingTimer = setInterval(() => {
    const pingFrame = encodeFrame(Buffer.alloc(0), 0x9);
    for (const s of sockets) {
      if (!s.destroyed) s.write(pingFrame);
    }
  }, 25000);
  pingTimer.unref?.();

  httpServer.on('close', () => clearInterval(pingTimer));

  httpServer.on('upgrade', (req, socket) => {
    let url;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== '/ws') return;

    const key = req.headers['sec-websocket-key'];
    const room = normalizeRoom(url.searchParams.get('room'));
    const role = url.searchParams.get('role') === 'pad' ? 'pad' : 'view';
    if (!key || !room) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = createHash('sha1').update(String(key) + WS_MAGIC).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n'
      + 'Upgrade: websocket\r\n'
      + 'Connection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.setNoDelay?.(true);
    sockets.add(socket);

    const leave = hub.join(room, role, socket);
    let buffer = Buffer.alloc(0);
    let fragments = [];
    let fragmentBytes = 0;

    const cleanup = () => {
      sockets.delete(socket);
      leave();
    };
    socket.on('close', cleanup);
    socket.on('error', () => {
      cleanup();
      socket.destroy();
    });

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const { error, frames, rest } = decodeFrames(buffer);
      buffer = rest;
      if (error) {
        socket.write(encodeFrame(Buffer.alloc(0), 0x8));
        socket.end();
        return;
      }
      for (const frame of frames) {
        if (frame.opcode === 0x8) {
          socket.write(encodeFrame(Buffer.alloc(0), 0x8));
          socket.end();
          return;
        }
        if (frame.opcode === 0x9) {
          socket.write(encodeFrame(frame.payload, 0xa));
          continue;
        }
        if (frame.opcode === 0xa) continue;

        if (frame.opcode === 0x1 || frame.opcode === 0x0) {
          fragmentBytes += frame.payload.length;
          if (fragmentBytes > MAX_PAYLOAD_BYTES) {
            socket.write(encodeFrame(Buffer.alloc(0), 0x8));
            socket.end();
            return;
          }
          fragments.push(frame.payload);
          if (frame.fin) {
            const text = Buffer.concat(fragments).toString('utf8');
            fragments = [];
            fragmentBytes = 0;
            hub.relayText(room, text, socket);
          }
        }
      }
    });
  });
}

export function infoMiddleware(req, res, next) {
  if ((req.url ?? '').split('?')[0] !== '/api/info') return next?.();
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ addresses: getLanAddresses() }));
}
