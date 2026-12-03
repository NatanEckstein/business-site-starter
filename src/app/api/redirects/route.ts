import { NextResponse } from 'next/server';
import { listRedirects } from '@core/content/entries';

/**
 * Internal endpoint read by the edge middleware, which cannot open a database
 * connection itself. Returns only enabled redirect rules — nothing sensitive,
 * and nothing that is not already observable by following a URL.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const rules = (await listRedirects())
      .filter((r) => r.enabled)
      .map((r) => ({ from: r.fromPath, to: r.toPath, status: r.statusCode }));
    return NextResponse.json({ rules }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ rules: [] }, { headers: { 'cache-control': 'no-store' } });
  }
}
