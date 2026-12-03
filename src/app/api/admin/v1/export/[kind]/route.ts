import { NextResponse, type NextRequest } from 'next/server';
import { withAdmin } from '@core/api/handler';
import { Errors } from '@core/api/response';
import { buildContentJson, buildSubmissionsCsv } from '@core/export/data';

/**
 * Exports (`@core/export/data`).
 *
 *   GET /api/admin/v1/export/submissions  → every enquiry as CSV
 *   GET /api/admin/v1/export/content      → settings, every entry and the media index as JSON
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ kind: string }> };

export async function GET(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'export:read', limit: { limit: 10, windowMs: 10 * 60_000 } }, async (_request, ctx) => {
    const { kind } = await context.params;
    if (kind === 'submissions') {
      const { filename, body } = await buildSubmissionsCsv(ctx.actor());
      return download(filename, body, 'text/csv; charset=utf-8');
    }
    if (kind === 'content') {
      const { filename, body } = await buildContentJson(ctx.actor());
      return download(filename, body, 'application/json; charset=utf-8');
    }
    return Errors.notFound('סוג הייצוא');
  })(req);
}

function download(filename: string, body: string, contentType: string) {
  return new NextResponse(body, {
    headers: {
      'content-type': contentType,
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
