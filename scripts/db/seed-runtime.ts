import { randomBytes } from 'node:crypto';
import { assertContentDatabases } from './content-preflight';

/** Seed runs as a short-lived process with database credentials, not web-app credentials. */
export async function runStarterSeed(options: { demo?: boolean } = {}): Promise<void> {
  // The databases must be this environment's, and at the current schema.
  const config = await assertContentDatabases();
  // The application env parser rejects its published development signing key in
  // production. This process serves no HTTP requests and never persists a session;
  // a one-use in-memory key avoids requiring unrelated deployment secrets.
  if (!process.env.SESSION_SECRET?.trim()) {
    process.env.SESSION_SECRET = randomBytes(32).toString('hex');
  }
  const { seedStarterData } = await import('../db-seed');
  await seedStarterData({ ...options, environment: config.environment });
}
