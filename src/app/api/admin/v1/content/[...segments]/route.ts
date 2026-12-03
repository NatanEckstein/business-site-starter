import type { NextRequest } from 'next/server';
import { withAdmin, readJson, translateError } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import {
  ContentError, createEntry, deleteEntry, entryUsage, getEntry, getSingleton, listEntries,
  listVersions, publishEntry, reorderEntries, restoreVersion, unpublishEntry, updateEntry,
} from '@core/content/entries';
import { getContentType } from '@core/content/registry';
import type { AdminContext } from '@core/api/context';
import { parseBoolean } from '@core/content/schema';
import { enumParam, intParam, stringParam } from '@core/api/params';
import type { Entry } from '@core/content/types';
import { sameJson } from '@core/util/json';

/**
 * Content API — one route for every content type.
 *
 *   GET    /api/admin/v1/content/:type                 list
 *   POST   /api/admin/v1/content/:type                 create
 *   POST   /api/admin/v1/content/:type/reorder         reorder
 *   GET    /api/admin/v1/content/:type/:id             read
 *   PATCH  /api/admin/v1/content/:type/:id             update
 *   DELETE /api/admin/v1/content/:type/:id             delete
 *   POST   /api/admin/v1/content/:type/:id/publish     publish
 *   POST   /api/admin/v1/content/:type/:id/unpublish   unpublish
 *   GET    /api/admin/v1/content/:type/:id/versions    history
 *   POST   /api/admin/v1/content/:type/:id/restore     restore a version
 *
 * Adding a content type adds its endpoints — there is no per-type route file to
 * write, and therefore no per-type place to forget an authorisation check.
 *
 * Three rules hold for every action below, and all are enforced here rather
 * than in each branch:
 *   • the id in the path must belong to the type in the path, so one type's
 *     endpoint is never a way to reach another type's entry;
 *   • `status` is not a field at all. An entry is published by the publish
 *     action, which needs `content:publish` and copies it to the content
 *     database, and leaves that state through unpublish or delete. A body that
 *     asks for any other state is refused rather than half-applied;
 *   • each action needs its own scope — `content:create`, `content:edit`,
 *     `content:delete`, `seo:write` for an entry's SEO fields. The broad
 *     `content:write` implies all four (see `@core/api/scopes`), so tokens
 *     issued before the split keep exactly the authority they had.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ segments: string[] }> };

async function segmentsOf(context: Ctx): Promise<[string, string?, string?]> {
  const { segments } = await context.params;
  return [segments[0] ?? '', segments[1], segments[2]];
}

/**
 * A body may echo the entry's current status — the editor sends back what it
 * was given — but may not ask for a different one. There is no way to reach
 * `published` except the publish action, and no way to leave it except
 * unpublish or delete, so any other value would describe a state the content
 * database does not agree with.
 */
function statusChangeRequested(raw: unknown, current: string): boolean {
  if (raw === undefined || raw === null || raw === '') return false;
  return raw !== current;
}

const STATUS_IS_AN_ACTION = 'אי אפשר לשנות סטטוס בשמירה. כדי להעלות לאתר או להסיר ממנו יש להשתמש בפעולות publish ו-unpublish.';

const STATUS_FILTERS = ['all', 'draft', 'published', 'archived'] as const;

export async function GET(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'content:read' }, async (request: NextRequest, _ctx: AdminContext) => {
    const [type, id, action] = await segmentsOf(context);
    const definition = getContentType(type);
    if (!definition) return Errors.notFound('סוג התוכן');

    if (!id) {
      if (definition.kind === 'singleton') return apiOk({ entry: await getSingleton(type) });
      const url = new URL(request.url);
      const requested = url.searchParams.get('status');
      if (requested !== null && !(STATUS_FILTERS as readonly string[]).includes(requested)) return Errors.badRequest('סינון סטטוס לא מוכר.');
      const result = await listEntries(type, {
        status: enumParam(url, 'status', STATUS_FILTERS, 'all'),
        search: stringParam(url, 'search'),
        limit: intParam(url, 'limit', { fallback: 50, min: 1, max: 200 }),
        offset: intParam(url, 'offset', { fallback: 0, max: 1_000_000 }),
      });
      return apiOk(result);
    }

    const entry = await getEntry(id);
    if (!entry || entry.type !== type) return Errors.notFound('הפריט');

    if (action === 'versions') return apiOk({ versions: await listVersions(id) });
    if (action === 'impact') return apiOk({ impact: await entryUsage(id) });
    return apiOk({ entry });
  })(req);
}

/**
 * Which parts of an entry a PATCH body would change. Values the caller echoes
 * back unchanged — the editor always sends every field — need no authority.
 */
function changedParts(existing: Entry, body: Record<string, unknown>): { content: boolean; seo: boolean } {
  const content =
    (body.title !== undefined && String(body.title) !== existing.title) ||
    (body.slug !== undefined && String(body.slug).trim() !== existing.slug) ||
    (body.data !== undefined && !sameJson(body.data, existing.data)) ||
    (body.sortOrder !== undefined && Number(body.sortOrder) !== existing.sortOrder) ||
    (body.featured !== undefined && parseBoolean(body.featured) !== undefined && parseBoolean(body.featured) !== existing.featured);
  const seo = body.seo !== undefined && !sameJson(body.seo, existing.seo);
  return { content, seo };
}

export async function POST(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: ['content:create', 'content:edit', 'content:publish'], idempotent: true }, async (request, ctx) => {
    const [type, id, action] = await segmentsOf(context);
    const definition = getContentType(type);
    if (!definition) return Errors.notFound('סוג התוכן');
    const body = await readJson(request);

    if (id === 'reorder') {
      if (!ctx.hasScope('content:edit')) return Errors.forbidden('content:edit');
      const ids = Array.isArray(body?.ids) && body.ids.every((item) => typeof item === 'string') ? (body.ids as string[]) : null;
      if (!ids) return Errors.badRequest('נדרשת רשימת מזהים.');
      if (ids.length > 500) return Errors.badRequest('אפשר לסדר עד 500 פריטים בפעולה אחת.');
      const result = await reorderEntries(type, ids, ctx.actor());
      return apiOk({ ok: true, ...result });
    }

    if (!id) {
      if (!ctx.hasScope('content:create')) return Errors.forbidden('content:create');
      if (!body) return Errors.badRequest();
      if (body.seo !== undefined && !ctx.hasScope('seo:write')) return Errors.forbidden('seo:write');
      if (statusChangeRequested(body.status, 'draft')) return Errors.badRequest(STATUS_IS_AN_ACTION);
      const entry = await createEntry(
        type,
        {
          slug: body.slug as string | undefined,
          title: String(body.title ?? ''),
          data: (body.data ?? {}) as Record<string, unknown>,
          seo: body.seo as never,
          featured: body.featured as boolean | undefined,
        },
        ctx.actor(),
      );
      return apiOk({ entry }, { status: 201 });
    }

    const existing = await getEntry(id);
    if (!existing || existing.type !== type) return Errors.notFound('הפריט');

    if (action === 'publish' || action === 'unpublish') {
      if (!ctx.hasScope('content:publish')) return Errors.forbidden('content:publish');
      const result = action === 'publish' ? await publishEntry(id, ctx.actor()) : await unpublishEntry(id, ctx.actor());
      return apiOk(result);
    }

    if (action === 'restore') {
      if (!ctx.hasScope('content:edit')) return Errors.forbidden('content:edit');
      const version = Number(body?.version);
      if (!Number.isInteger(version)) return Errors.badRequest('נדרש מספר גרסה.');
      // `expectedVersion`: the entry's version as the person restoring saw it,
      // exactly like `version` on an update. When it is given (the admin
      // always sends it) a restore cannot silently overwrite a change saved
      // meanwhile in another tab: it is refused with 409, as an update is.
      const expected = body?.expectedVersion === undefined ? undefined : Number(body.expectedVersion);
      if (expected !== undefined && !Number.isInteger(expected)) return Errors.badRequest('גרסה צפויה לא תקינה.');
      return apiOk({ entry: await restoreVersion(id, version, ctx.actor(), expected) });
    }

    return Errors.notFound('הפעולה');
  })(req);
}

export async function PATCH(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: ['content:edit', 'seo:write'] }, async (request, ctx) => {
    const [type, id] = await segmentsOf(context);
    const definition = getContentType(type);
    if (!definition) return Errors.notFound('סוג התוכן');
    if (!id) return Errors.badRequest('נדרש מזהה פריט.');

    const body = await readJson(request);
    if (!body) return Errors.badRequest();

    const existing = await getEntry(id);
    if (!existing || existing.type !== type) return Errors.notFound('הפריט');

    if (statusChangeRequested(body.status, existing.status)) return Errors.badRequest(STATUS_IS_AN_ACTION);

    const changes = changedParts(existing, body);
    if (changes.content && !ctx.hasScope('content:edit')) return Errors.forbidden('content:edit');
    if (changes.seo && !ctx.hasScope('seo:write')) return Errors.forbidden('seo:write');

    const entry = await updateEntry(
      id,
      {
        slug: (body.slug as string | undefined) ?? existing.slug,
        title: String(body.title ?? existing.title),
        data: (body.data ?? existing.data) as Record<string, unknown>,
        seo: (body.seo ?? existing.seo) as never,
        sortOrder: body.sortOrder as number | undefined,
        featured: body.featured as boolean | undefined,
      },
      ctx.actor(),
      body.version === undefined ? undefined : Number(body.version),
    );
    return apiOk({ entry });
  })(req);
}

export async function DELETE(req: NextRequest, context: Ctx) {
  return withAdmin({ scope: 'content:delete' }, async (_request, ctx) => {
    const [type, id] = await segmentsOf(context);
    if (!getContentType(type)) return Errors.notFound('סוג התוכן');
    if (!id) return Errors.badRequest('נדרש מזהה פריט.');

    const existing = await getEntry(id);
    if (!existing || existing.type !== type) return Errors.notFound('הפריט');
    // Removing a published entry takes it off the live site, which is the same
    // authority `unpublish` needs.
    if (existing.status === 'published' && !ctx.hasScope('content:publish')) {
      return Errors.forbidden('content:publish');
    }

    try {
      await deleteEntry(id, ctx.actor());
      return apiOk({ ok: true });
    } catch (error) {
      if (error instanceof ContentError) return translateError(error);
      throw error;
    }
  })(req);
}
