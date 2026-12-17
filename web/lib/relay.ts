import { Redis } from '@upstash/redis';

export type RelayMessage = Record<string, unknown> & { type: string };

export const CODE_TTL_SECONDS = 180;
export const QUEUE_TTL_SECONDS = 300;

export function parseRelayMessage(raw: string): RelayMessage | null {
  try {
    const message = JSON.parse(raw) as unknown;
    if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
    if (typeof (message as { type?: unknown }).type !== 'string') return null;
    return message as RelayMessage;
  } catch {
    return null;
  }
}

export function isValidCode(code: unknown): code is string {
  return typeof code === 'string' && /^\d{8}$/.test(code);
}

export function isValidTap(message: RelayMessage): boolean {
  return (
    message.action === 'tap' &&
    isNormalized(message.x) &&
    isNormalized(message.y)
  );
}

export function isValidSwipe(message: RelayMessage): boolean {
  return (
    message.action === 'swipe' &&
    isNormalized(message.x1) &&
    isNormalized(message.y1) &&
    isNormalized(message.x2) &&
    isNormalized(message.y2)
  );
}

export function isValidCommand(message: RelayMessage): boolean {
  const actions = new Set(['capture', 'tap', 'swipe', 'back', 'home']);
  if (!actions.has(String(message.action))) return false;
  if (message.action === 'tap') return isValidTap(message);
  if (message.action === 'swipe') return isValidSwipe(message);
  return true;
}

export function isValidFrame(message: RelayMessage): boolean {
  return (
    message.type === 'frame' &&
    typeof message.data === 'string' &&
    message.data.length <= 1_500_000 &&
    /^[A-Za-z0-9+/]+=*$/.test(message.data)
  );
}

export function getRedisClient(): Redis {
  const url =
    process.env.KV_REST_API_URL ??
    process.env.UPSTASH_REDIS_REST_URL;
  const token =
    process.env.KV_REST_API_TOKEN ??
    process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new Error('Redis credentials are missing');
  }
  return new Redis({ url, token });
}

export function codeKey(code: string): string {
  return `remote-control-phone:code:${code}`;
}

export function pendingKey(connectionId: string): string {
  return `remote-control-phone:pending:${connectionId}`;
}

export function pairKey(connectionId: string): string {
  return `remote-control-phone:pair:${connectionId}`;
}

export function queueKey(connectionId: string): string {
  return `remote-control-phone:queue:${connectionId}`;
}

export function attemptKey(address: string): string {
  return `remote-control-phone:attempt:${address}`;
}

function isNormalized(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}
