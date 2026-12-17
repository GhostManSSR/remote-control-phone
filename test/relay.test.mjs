import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer as createTcpServer } from 'node:net';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const root = fileURLToPath(new URL('../', import.meta.url));
const serverPath = fileURLToPath(new URL('../server.mjs', import.meta.url));
let relayProcess;
let relayUrl;
const clients = new Set();

async function getFreePort() {
  const listener = createTcpServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const address = listener.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

function openClient(role) {
  const socket = new WebSocket(`${relayUrl.replace('http:', 'ws:')}/ws?role=${role}`);
  clients.add(socket);
  socket.on('close', () => clients.delete(socket));
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
  });
}

function nextMessage(socket, predicate, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('message', onMessage);
      reject(new Error('Timed out waiting for relay message'));
    }, timeout);
    const onMessage = (data) => {
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!predicate(message)) return;
      clearTimeout(timer);
      socket.off('message', onMessage);
      resolve(message);
    };
    socket.on('message', onMessage);
  });
}

async function waitForHealth() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${relayUrl}/healthz`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw new Error('Relay server did not start');
}

before(async () => {
  const port = await getFreePort();
  relayUrl = `http://127.0.0.1:${port}`;
  relayProcess = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
    stdio: 'ignore',
  });
  await waitForHealth();
});

after(async () => {
  for (const client of clients) client.terminate();
  relayProcess.kill('SIGTERM');
  await once(relayProcess, 'exit');
});

test('serves the panel and a no-store health endpoint', async () => {
  const health = await fetch(`${relayUrl}/healthz`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });

  const page = await fetch(relayUrl);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(await page.text(), /Remote Control Phone/);
});

test('requires phone approval before relaying commands and frames', async () => {
  const phone = await openClient('phone');
  const registered = nextMessage(phone, (message) => message.type === 'registered');
  phone.send(JSON.stringify({ type: 'register', code: '24681357' }));
  await registered;

  const pc = await openClient('pc');
  const pairRequest = nextMessage(phone, (message) => message.type === 'pair_request');
  const waiting = nextMessage(pc, (message) => message.type === 'waiting_for_approval');
  pc.send(JSON.stringify({ type: 'join', code: '24681357' }));
  const [request] = await Promise.all([pairRequest, waiting]);

  const notPaired = nextMessage(pc, (message) => message.code === 'not_paired');
  pc.send(JSON.stringify({ type: 'command', action: 'tap', x: 0.2, y: 0.7 }));
  await notPaired;

  const phonePaired = nextMessage(phone, (message) => message.type === 'paired');
  const pcPaired = nextMessage(pc, (message) => message.type === 'paired');
  phone.send(JSON.stringify({
    type: 'pair_response',
    requestId: request.requestId,
    approved: true,
  }));
  await Promise.all([phonePaired, pcPaired]);

  const tapReceived = nextMessage(phone, (message) => message.type === 'command');
  pc.send(JSON.stringify({ type: 'command', action: 'tap', x: 0.2, y: 0.7 }));
  assert.deepEqual(
    (({ type, action, x, y }) => ({ type, action, x, y }))(await tapReceived),
    { type: 'command', action: 'tap', x: 0.2, y: 0.7 },
  );

  const frameReceived = nextMessage(pc, (message) => message.type === 'frame');
  phone.send(JSON.stringify({ type: 'frame', data: '/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==' }));
  assert.equal((await frameReceived).data, '/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==');

  const disconnected = nextMessage(pc, (message) => message.type === 'peer_disconnected');
  phone.close();
  await disconnected;
});

test('does not pair a computer when the phone denies the request', async () => {
  const phone = await openClient('phone');
  const registered = nextMessage(phone, (message) => message.type === 'registered');
  phone.send(JSON.stringify({ type: 'register', code: '13572468' }));
  await registered;

  const pc = await openClient('pc');
  const pairRequest = nextMessage(phone, (message) => message.type === 'pair_request');
  const rejected = nextMessage(pc, (message) => message.type === 'pair_rejected');
  pc.send(JSON.stringify({ type: 'join', code: '13572468' }));
  const request = await pairRequest;
  phone.send(JSON.stringify({
    type: 'pair_response',
    requestId: request.requestId,
    approved: false,
  }));
  await rejected;
});
