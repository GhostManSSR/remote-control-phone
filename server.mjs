import { createReadStream, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

const root = fileURLToPath(new URL('.', import.meta.url));
const publicRoot = join(root, 'public');
const port = Number(process.env.PORT ?? 8787);
const codes = new Map();
const connections = new WeakMap();
const attempts = new Map();
const MAX_PAYLOAD = 1_500_000;

const server = createServer((request, response) => {
  const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
  if (pathname === '/healthz') {
    response.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    }).end('{"status":"ok"}');
    return;
  }
  const allowed = new Set(['/', '/index.html', '/controller.js']);
  if (!allowed.has(pathname)) {
    response.writeHead(404).end('Not found');
    return;
  }
  const file = join(publicRoot, pathname === '/' ? 'index.html' : pathname.slice(1));
  try {
    const size = statSync(file).size;
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
    response.writeHead(200, {
      'Content-Length': size,
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:",
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404).end('Not found');
  }
});

const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const origin = request.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== request.headers.host) {
        socket.destroy();
        return;
      }
    } catch {
      socket.destroy();
      return;
    }
  }
  webSocketServer.handleUpgrade(request, socket, head, (client) => {
    webSocketServer.emit('connection', client, request, url);
  });
});

function send(socket, value) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value));
}

function forgetRegistration(socket) {
  const connection = connections.get(socket);
  if (connection?.code && codes.get(connection.code)?.phone === socket) {
    codes.delete(connection.code);
  }
}

function endPair(socket, notifyPeer = true) {
  const connection = connections.get(socket);
  const pair = connection?.pair;
  if (!pair) return;
  const peer = pair.phone === socket ? pair.pc : pair.phone;
  connections.get(pair.phone).pair = null;
  connections.get(pair.pc).pair = null;
  if (notifyPeer) send(peer, { type: 'peer_disconnected' });
}

webSocketServer.on('connection', (socket, request, url) => {
  const role = url.searchParams.get('role');
  if (role !== 'phone' && role !== 'pc') {
    socket.close(1008, 'Invalid role');
    return;
  }
  connections.set(socket, { role, code: null, pair: null, pending: null });

  socket.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      socket.close(1008, 'Invalid message');
      return;
    }

    const connection = connections.get(socket);
    if (message.type === 'register' && connection.role === 'phone' && !connection.code) {
      if (typeof message.code !== 'string' || !/^\d{8}$/.test(message.code) || codes.has(message.code)) {
        send(socket, { type: 'error', code: 'invalid_code' });
        return;
      }
      connection.code = message.code;
      codes.set(message.code, { phone: socket, expiresAt: Date.now() + 180_000 });
      setTimeout(() => {
        if (codes.get(message.code)?.phone === socket) {
          codes.delete(message.code);
          send(socket, { type: 'error', code: 'code_expired' });
        }
      }, 180_000).unref();
      send(socket, { type: 'registered' });
      return;
    }

    if (message.type === 'join' && connection.role === 'pc' && !connection.pair) {
      const address = request.socket.remoteAddress ?? 'unknown';
      const now = Date.now();
      const record = attempts.get(address) ?? { count: 0, expiresAt: now + 60_000 };
      if (record.expiresAt <= now) {
        record.count = 0;
        record.expiresAt = now + 60_000;
      }
      record.count += 1;
      attempts.set(address, record);
      if (record.count > 10) {
        send(socket, { type: 'error', code: 'rate_limited' });
        socket.close(1008, 'Too many attempts');
        return;
      }
      const registration = typeof message.code === 'string' ? codes.get(message.code) : null;
      if (!registration || registration.expiresAt <= now || registration.phone.readyState !== WebSocket.OPEN) {
        send(socket, { type: 'error', code: 'code_expired' });
        return;
      }
      const phoneConnection = connections.get(registration.phone);
      if (phoneConnection.pair || phoneConnection.pending) {
        send(socket, { type: 'error', code: 'phone_busy' });
        return;
      }
      const requestId = randomUUID();
      phoneConnection.pending = { pc: socket, requestId, code: message.code };
      connection.pending = { phone: registration.phone, requestId, code: message.code };
      send(registration.phone, { type: 'pair_request', requestId });
      send(socket, { type: 'waiting_for_approval' });
      return;
    }

    if (message.type === 'pair_response' && connection.role === 'phone') {
      const pending = connection.pending;
      if (!pending || message.requestId !== pending.requestId || typeof message.approved !== 'boolean') return;
      const pcConnection = connections.get(pending.pc);
      if (!message.approved) {
        connection.pending = null;
        pcConnection.pending = null;
        send(pending.pc, { type: 'pair_rejected' });
        return;
      }
      const pair = { phone: socket, pc: pending.pc };
      connection.pending = null;
      pcConnection.pending = null;
      connection.pair = pair;
      pcConnection.pair = pair;
      codes.delete(pending.code);
      connection.code = null;
      send(socket, { type: 'paired' });
      send(pending.pc, { type: 'paired' });
      return;
    }

    const pair = connection.pair;
    if (!pair) {
      send(socket, { type: 'error', code: 'not_paired' });
      return;
    }
    const peer = pair.phone === socket ? pair.pc : pair.phone;
    if (connection.role === 'pc') {
      const actions = new Set(['capture', 'tap', 'swipe', 'back', 'home']);
      if (message.type !== 'command' || !actions.has(message.action)) return;
      if (message.action === 'tap' &&
          (!Number.isFinite(message.x) || !Number.isFinite(message.y) ||
           message.x < 0 || message.x > 1 || message.y < 0 || message.y > 1)) return;
      if (message.action === 'swipe' &&
          (![message.x1, message.y1, message.x2, message.y2].every(Number.isFinite) ||
           [message.x1, message.y1, message.x2, message.y2].some((value) => value < 0 || value > 1))) return;
      send(peer, {
        type: 'command',
        action: message.action,
        x: message.x,
        y: message.y,
        x1: message.x1,
        y1: message.y1,
        x2: message.x2,
        y2: message.y2,
        duration: Math.min(800, Math.max(100, Number(message.duration) || 350)),
      });
    } else if (message.type === 'frame' && typeof message.data === 'string' &&
               message.data.length <= MAX_PAYLOAD - 256 &&
               /^[A-Za-z0-9+/]+=*$/.test(message.data)) {
      send(peer, { type: 'frame', data: message.data });
    }
  });

  socket.on('close', () => {
    const connection = connections.get(socket);
    if (connection?.pending) {
      const other = connection.pending.pc ?? connection.pending.phone;
      const otherConnection = connections.get(other);
      if (otherConnection) otherConnection.pending = null;
      send(other, { type: 'pair_rejected' });
    }
    forgetRegistration(socket);
    endPair(socket);
  });

  socket.on('error', (error) => console.error('WebSocket error:', error.message));
});

setInterval(() => {
  for (const [address, record] of attempts) {
    if (record.expiresAt <= Date.now()) attempts.delete(address);
  }
}, 60_000).unref();

const host = process.env.HOST ?? '0.0.0.0';
server.listen(port, host, () => {
  console.log(`Remote Control Phone relay listening on ${host}:${port}`);
});
