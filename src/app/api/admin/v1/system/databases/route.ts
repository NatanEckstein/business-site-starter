import { withAdmin } from '@core/api/handler';
import { apiOk, Errors } from '@core/api/response';
import { readJsonObject } from '@core/api/body';
import { databaseReadiness, prepareDatabases } from '@core/db/prepare';
import { writeAudit } from '@core/util/audit';

/**
 * The databases, as the admin sees them (`src/core/db/prepare.ts`).
 *
 *   GET   where they stand: ready, waiting for setup (and what it would do),
 *         or a problem a person has to look at.
 *   POST  prepare them: stamp, schema, starter content once. A person in the
 *         admin only, who confirms the environment the page showed them.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export const GET = withAdmin({ scope: 'system:read' }, async () => apiOk({ databases: await databaseReadiness() }));

export const POST = withAdmin({ scope: 'settings:write' }, async (req, ctx) => {
  if (ctx.actorType !== 'admin') return Errors.forbidden('interactive admin session');
  const body = await readJsonObject(req);
  const environment = typeof body?.environment === 'string' ? body.environment : '';
  if (!environment) return Errors.badRequest('חסרה הסביבה שאושרה.');
  const outcome = await prepareDatabases(environment);
  await writeAudit({
    actorType: ctx.actorType, actorId: ctx.actorId, action: 'databases.prepare',
    entityType: 'system', entityId: environment, success: outcome.ok, ipHash: ctx.ipHash,
  });
  return apiOk(outcome);
});
