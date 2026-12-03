import { type NextRequest } from 'next/server';
import { draftMode } from 'next/headers';
import { localRedirect } from '@core/security/redirect';

/** Leaves preview mode and returns to the published version of the page. */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  (await draftMode()).disable();
  return localRedirect(req.nextUrl.searchParams.get('to'), { headers: { 'cache-control': 'no-store' } });
}
