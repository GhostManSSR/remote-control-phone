import { getRedisClient } from '../../../lib/relay';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const pong = await getRedisClient().ping();
    return Response.json({ status: pong === 'PONG' ? 'ok' : 'degraded' }, {
      status: pong === 'PONG' ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return Response.json({ status: 'degraded' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
