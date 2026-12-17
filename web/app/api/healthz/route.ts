import { getRedisClient } from '../../../lib/relay';

export const runtime = 'nodejs';

export async function GET() {
  const commit = process.env.VERCEL_GIT_COMMIT_SHA ?? 'local';
  try {
    const pong = await getRedisClient().ping();
    return Response.json({ status: pong === 'PONG' ? 'ok' : 'degraded', commit }, {
      status: pong === 'PONG' ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch {
    return Response.json({ status: 'degraded', commit }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
