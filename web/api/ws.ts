import { randomUUID } from 'node:crypto';
import { upgradeWebSocket, type WebSocketData } from '@vercel/functions';
import { WebSocket } from 'ws';
import {
  attemptKey,
  CODE_TTL_SECONDS,
  codeKey,
  getRedisClient,
  isValidCode,
  isValidCommand,
  isValidFrame,
  pairKey,
  pendingKey,
  parseRelayMessage,
  QUEUE_TTL_SECONDS,
  queueKey,
  type RelayMessage,
} from '../lib/relay';

type Role = 'phone' | 'pc';
type PendingPair = {
  phoneId: string;
  pcId: string;
  requestId: string;
  code: string;
};

function toText(data: WebSocketData): string {
  if (typeof data === 'string') return data;
  if (Buffer.isBuffer(data)) return data.toString('utf8');
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8');
  return Buffer.concat(data as Buffer[]).toString('utf8');
}

async function sendToConnection(
  redis: ReturnType<typeof getRedisClient>,
  connectionId: string,
  message: RelayMessage,
) {
  const key = queueKey(connectionId);
  await redis.rpush(key, JSON.stringify(message));
  await redis.expire(key, QUEUE_TTL_SECONDS);
}

async function clearPendingPair(
  redis: ReturnType<typeof getRedisClient>,
  connectionId: string,
  role: Role,
) {
  const raw = await redis.get<string>(pendingKey(connectionId));
  if (!raw) return;
  let pending: PendingPair;
  try {
    pending = JSON.parse(raw) as PendingPair;
  } catch {
    await redis.del(pendingKey(connectionId));
    return;
  }
  const otherId = role === 'phone' ? pending.pcId : pending.phoneId;
  await redis.del(pendingKey(pending.phoneId), pendingKey(pending.pcId));
  await sendToConnection(redis, otherId, { type: 'pair_rejected' });
}

async function clearPair(
  redis: ReturnType<typeof getRedisClient>,
  connectionId: string,
) {
  const peerId = await redis.get<string>(pairKey(connectionId));
  if (!peerId) return;
  await redis.del(pairKey(connectionId), pairKey(peerId));
  await sendToConnection(redis, peerId, { type: 'peer_disconnected' });
}

async function cleanupConnection(
  redis: ReturnType<typeof getRedisClient>,
  connectionId: string,
  role: Role,
  code: string | null,
) {
  await clearPendingPair(redis, connectionId, role);
  await clearPair(redis, connectionId);
  if (code) {
    const owner = await redis.get<string>(codeKey(code));
    if (owner === connectionId) await redis.del(codeKey(code));
  }
}

const apiHandler = {
  async fetch(request: Request) {
    const url = new URL(request.url);
    const role = url.searchParams.get('role');
    if (role !== 'phone' && role !== 'pc') {
      return new Response('Invalid role', { status: 400 });
    }

    const origin = request.headers.get('origin');
    const host = request.headers.get('host') ?? url.host;
    if (origin) {
      try {
        if (new URL(origin).host !== host) {
          return new Response('Forbidden origin', { status: 403 });
        }
      } catch {
        return new Response('Forbidden origin', { status: 403 });
      }
    }

    let redis: ReturnType<typeof getRedisClient>;
    try {
      redis = getRedisClient();
    } catch {
      return new Response('Redis is unavailable', { status: 503 });
    }

    const connectionId = randomUUID();
    const address =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
      request.headers.get('x-real-ip') ??
      'unknown';

    return upgradeWebSocket(
      (ws) => {
        let code: string | null = null;
        let codeExpiresAt = 0;
        let closed = false;

        const sendLocal = (message: RelayMessage) => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
        };

        const pollQueue = async () => {
          if (closed) return;
          try {
            const raw = await redis.lpop<string>(queueKey(connectionId));
            if (raw) {
              const message = parseRelayMessage(raw);
              if (message) sendLocal(message);
            }
            if (code && codeExpiresAt <= Date.now()) {
              const owner = await redis.get<string>(codeKey(code));
              if (owner === connectionId) await redis.del(codeKey(code));
              sendLocal({ type: 'error', code: 'code_expired' });
              code = null;
            }
          } catch (error) {
            console.error('Relay queue poll failed', error);
          }
        };

        const timer = setInterval(() => {
          void pollQueue();
        }, 100);

        ws.on('message', async (data: WebSocketData) => {
          const message = parseRelayMessage(toText(data));
          if (!message) {
            ws.close(1008, 'Invalid message');
            return;
          }

          try {
            if (message.type === 'register' && role === 'phone' && !code) {
              if (!isValidCode(message.code)) {
                sendLocal({ type: 'error', code: 'invalid_code' });
                return;
              }
              const result = await redis.set(codeKey(message.code), connectionId, {
                nx: true,
                ex: CODE_TTL_SECONDS,
              });
              if (result !== 'OK') {
                sendLocal({ type: 'error', code: 'invalid_code' });
                return;
              }
              code = message.code;
              codeExpiresAt = Date.now() + CODE_TTL_SECONDS * 1000;
              sendLocal({ type: 'registered' });
              return;
            }

            if (message.type === 'join' && role === 'pc') {
              const attempts = await redis.incr(attemptKey(address));
              await redis.expire(attemptKey(address), 60);
              if (attempts > 10) {
                sendLocal({ type: 'error', code: 'rate_limited' });
                ws.close(1008, 'Too many attempts');
                return;
              }
              if (!isValidCode(message.code)) {
                sendLocal({ type: 'error', code: 'code_expired' });
                return;
              }
              const phoneId = await redis.get<string>(codeKey(message.code));
              if (!phoneId) {
                sendLocal({ type: 'error', code: 'code_expired' });
                return;
              }
              const [pending, pair] = await Promise.all([
                redis.get(pendingKey(phoneId)),
                redis.get(pairKey(phoneId)),
              ]);
              if (pending || pair) {
                sendLocal({ type: 'error', code: 'phone_busy' });
                return;
              }
              const requestId = randomUUID();
              const pendingPair: PendingPair = {
                phoneId,
                pcId: connectionId,
                requestId,
                code: message.code,
              };
              await Promise.all([
                redis.set(pendingKey(phoneId), JSON.stringify(pendingPair), {
                  ex: CODE_TTL_SECONDS,
                }),
                redis.set(pendingKey(connectionId), JSON.stringify(pendingPair), {
                  ex: CODE_TTL_SECONDS,
                }),
              ]);
              await sendToConnection(redis, phoneId, {
                type: 'pair_request',
                requestId,
              });
              sendLocal({ type: 'waiting_for_approval' });
              return;
            }

            if (message.type === 'pair_response' && role === 'phone') {
              const raw = await redis.get<string>(pendingKey(connectionId));
              if (!raw) return;
              const pending = JSON.parse(raw) as PendingPair;
              if (
                pending.requestId !== message.requestId ||
                typeof message.approved !== 'boolean'
              ) {
                return;
              }
              if (!message.approved) {
                await redis.del(pendingKey(pending.phoneId), pendingKey(pending.pcId));
                await sendToConnection(redis, pending.pcId, {
                  type: 'pair_rejected',
                });
                return;
              }
              await Promise.all([
                redis.set(pairKey(pending.phoneId), pending.pcId),
                redis.set(pairKey(pending.pcId), pending.phoneId),
              ]);
              await redis.del(
                pendingKey(pending.phoneId),
                pendingKey(pending.pcId),
                codeKey(pending.code),
              );
              code = null;
              await sendToConnection(redis, pending.phoneId, { type: 'paired' });
              await sendToConnection(redis, pending.pcId, { type: 'paired' });
              return;
            }

            const peerId = await redis.get<string>(pairKey(connectionId));
            if (!peerId) {
              sendLocal({ type: 'error', code: 'not_paired' });
              return;
            }
            if (role === 'pc' && isValidCommand(message)) {
              await sendToConnection(redis, peerId, message);
              return;
            }
            if (role === 'phone' && isValidFrame(message)) {
              await sendToConnection(redis, peerId, message);
            }
          } catch (error) {
            console.error('Relay message failed', error);
            sendLocal({ type: 'error', code: 'relay_failure' });
          }
        });

        ws.on('close', () => {
          closed = true;
          clearInterval(timer);
          void cleanupConnection(redis, connectionId, role, code).catch((error) => {
            console.error('Relay cleanup failed', error);
          });
        });
        ws.on('error', (error) => {
          console.error('Vercel WebSocket error', error);
        });
      },
      { maxPayload: 1_500_000 },
    );
  },
};

export default apiHandler;
