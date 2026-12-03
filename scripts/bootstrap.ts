/**
 * `npm run bootstrap` — bring both databases to the current schema. Safe to
 * run again: what is done is skipped. It reads both databases first and stops,
 * changing nothing, if they belong to another environment, are swapped, or
 * are newer than this code (`scripts/db/preflight.ts`).
 *
 *   npm run bootstrap -- --check   read and report only; change nothing
 *
 * It never adds content. For production this is the only database command:
 * run it before deploying code that needs a schema change (docs/DEPLOY.md).
 */
import './lib/load-env';
import { runDatabaseSetup, reportBootstrapError } from './db/run';

const check = process.argv.includes('--check');

void runDatabaseSetup({ check }).then(() => {
  if (!check) console.info('Bootstrap הושלם; המבנה של שני המסדים אומת.');
}).catch(reportBootstrapError);
