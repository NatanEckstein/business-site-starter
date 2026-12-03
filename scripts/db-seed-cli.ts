/**
 * `npm run db:seed` — starter content only (legal page drafts, home and contact
 * pages, menus), once in the life of a database. `-- --demo` adds the example
 * site as well. `npm run setup` runs both for local development.
 */
import './lib/load-env';
import { reportBootstrapError } from './db/run';
import { runStarterSeed } from './db/seed-runtime';

void runStarterSeed({ demo: process.argv.includes('--demo') }).catch(reportBootstrapError);
