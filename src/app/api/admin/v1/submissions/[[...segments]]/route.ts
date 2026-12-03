import type { NextRequest } from 'next/server';
import { withAdmin, readJson } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import {
  addSubmissionNote, anonymizeSubmission, deleteSubmission, getSubmission, listSubmissions, setSubmissionStatus,
} from '@core/forms/service';
import { intParam, stringParam } from '@core/api/params';
import { notificationStatus } from '@core/integrations/notifications';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ segments?: string[] }> };

export async function GET(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'submissions:read' }, async (request) => {
    const segments = (await context.params).segments ?? [];
    const [id] = segments;
    if (!id || id === 'all') {
      const url = new URL(request.url);
      return apiOk(
        await listSubmissions({
          status: stringParam(url, 'status', 40),
          formKey: stringParam(url, 'form', 80),
          search: stringParam(url, 'search'),
          limit: intParam(url, 'limit', { fallback: 50, min: 1, max: 200 }),
          offset: intParam(url, 'offset', { fallback: 0, max: 1_000_000 }),
        }),
      );
    }
    const submission = await getSubmission(id);
    if (!submission) return Errors.notFound('הפנייה');
    return apiOk({ submission, notification: await notificationStatus(id) });
  })(req);
}

export async function POST(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'submissions:write' }, async (request, ctx) => {
    const segments = (await context.params).segments ?? [];
    const [id, action] = segments;
    if (!id) return Errors.badRequest();
    // A note or an anonymisation for an id that does not exist would leave an
    // orphan row behind; the enquiry must exist first.
    if (!(await getSubmission(id))) return Errors.notFound('הפנייה');
    const body = await readJson(request);

    if (action === 'anonymize') {
      await anonymizeSubmission(id, ctx.actor());
      return apiOk({ ok: true });
    }
    if (action === 'notes') {
      const note = String(body?.note ?? '').trim();
      if (!note) return Errors.badRequest('ההערה ריקה.');
      await addSubmissionNote(id, note, ctx.actor());
      return apiOk({ ok: true }, { status: 201 });
    }
    return Errors.notFound('הפעולה');
  })(req);
}

export async function PATCH(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'submissions:write' }, async (request, ctx) => {
    const segments = (await context.params).segments ?? [];
    const [id] = segments;
    if (!id) return Errors.badRequest();
    if (!(await getSubmission(id))) return Errors.notFound('הפנייה');
    const body = await readJson(request);
    const status = String(body?.status ?? '');
    if (!status) return Errors.badRequest('נדרש סטטוס.');
    await setSubmissionStatus(id, status, ctx.actor());
    return apiOk({ ok: true });
  })(req);
}

export async function DELETE(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'submissions:write' }, async (_request, ctx) => {
    const segments = (await context.params).segments ?? [];
    const [id] = segments;
    if (!id) return Errors.badRequest();
    await deleteSubmission(id, ctx.actor());
    return apiOk({ ok: true });
  })(req);
}
