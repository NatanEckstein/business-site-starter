import { NextResponse } from 'next/server';
import { publicHealth } from '@core/util/health';

/**
 * Public health probe for uptime monitoring. Deliberately shallow: "ok" or
 * "error", with no hint about which subsystem is struggling.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const result = await publicHealth();
  return NextResponse.json(result, {
    status: result.status === 'ok' ? 200 : 503,
    headers: { 'cache-control': 'no-store' },
  });
}
