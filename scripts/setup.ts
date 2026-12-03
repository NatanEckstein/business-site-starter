/**
 * `npm run setup` — from a fresh clone to a running site and admin, locally,
 * with no account at any provider.
 *
 *   1. `.env.local`: created from `.env.example` when missing, with a random
 *      SESSION_SECRET, a local admin address and a password login (the
 *      password is generated and printed once; only its hash is stored).
 *      Values already in the file are never changed.
 *   2. Both local SQLite databases, at the current schema (`npm run bootstrap`).
 *   3. Starter content and the example site — once. Running setup again keeps
 *      every edit and every deletion (`scripts/db-seed.ts`).
 *
 * Options: `-- --no-demo` for starter content only.
 * Environment: SETUP_ADMIN_EMAIL, SETUP_ADMIN_PASSWORD to choose them yourself.
 *
 * Local development only: it refuses to run when APP_ENV is preview or
 * production. Deploying is `npm run bootstrap` against the real databases
 * (docs/DEPLOY.md).
 */
import './lib/load-env';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { runDatabaseSetup, reportBootstrapError } from './db/run';
import { runStarterSeed } from './db/seed-runtime';

const ENV_FILE = '.env.local';

function readEnvFile(): string {
  return existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8') : '';
}

function currentValue(text: string, name: string): string {
  const match = new RegExp(`^${name}=(.*)$`, 'm').exec(text);
  return (match?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
}

/** Set `name` in the file when it is absent or empty; never replace a value. */
function ensureValue(text: string, name: string, value: string): { text: string; changed: boolean } {
  if (currentValue(text, name)) return { text, changed: false };
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, 'm');
  return { text: pattern.test(text) ? text.replace(pattern, line) : `${text.trimEnd()}\n${line}\n`, changed: true };
}

async function prepareEnvFile(): Promise<{ email: string; password: string | null }> {
  if (!existsSync(ENV_FILE)) {
    copyFileSync('.env.example', ENV_FILE);
    console.info(`✓ נוצר ${ENV_FILE} מתוך .env.example`);
  }
  let text = readEnvFile();
  const email = currentValue(text, 'ADMIN_EMAILS').split(',')[0]?.trim() || process.env.SETUP_ADMIN_EMAIL?.trim() || 'admin@example.com';
  let password: string | null = null;

  const steps: Array<[string, () => string]> = [
    ['APP_ENV', () => 'development'],
    ['SESSION_SECRET', () => randomBytes(32).toString('hex')],
    ['ADMIN_EMAILS', () => email],
  ];
  for (const [name, make] of steps) {
    const result = ensureValue(text, name, make());
    text = result.text;
    if (result.changed) console.info(`✓ ${name} הוגדר ב-${ENV_FILE}`);
  }
  if (!currentValue(text, 'ADMIN_PASSWORD_HASH')) {
    const { hashPassword } = await import('../src/core/security/crypto');
    password = process.env.SETUP_ADMIN_PASSWORD?.trim() || randomBytes(12).toString('base64url');
    text = ensureValue(text, 'ADMIN_PASSWORD_HASH', hashPassword(password)).text;
    console.info(`✓ כניסה בסיסמה לפיתוח הוגדרה ב-${ENV_FILE} (נשמר רק ה-hash)`);
  }
  writeFileSync(ENV_FILE, text);

  // This process loaded the file before it changed; take the new values in.
  for (const name of ['APP_ENV', 'SESSION_SECRET', 'ADMIN_EMAILS', 'ADMIN_PASSWORD_HASH']) {
    if (!process.env[name]?.trim()) process.env[name] = currentValue(text, name);
  }
  return { email, password };
}

async function main(): Promise<void> {
  const environment = (process.env.APP_ENV ?? '').trim();
  if (environment === 'preview' || environment === 'production') {
    console.error(`npm run setup מיועד לפיתוח מקומי, ו-APP_ENV=${environment}. לפריסה: npm run bootstrap (docs/DEPLOY.md).`);
    process.exit(1);
  }
  console.info('הקמה מקומית\n');
  const { email, password } = await prepareEnvFile();

  console.info('\nמסדי נתונים מקומיים:');
  await runDatabaseSetup();

  console.info('');
  await runStarterSeed({ demo: !process.argv.includes('--no-demo') });

  console.info(`
──────────────────────────────────────────────
ההקמה הושלמה.

  npm run dev
  האתר:          http://localhost:3000
  ממשק הניהול:   http://localhost:3000/admin
  כניסה:         ${email}${password ? `\n  סיסמה:         ${password}   (מוצגת פעם אחת; נשמרה כ-hash ב-${ENV_FILE})` : `\n  סיסמה:         זו שהוגדרה קודם (להחלפה: npm run hash:password)`}

הרצה חוזרת של npm run setup בטוחה: היא לא משנה ערכים קיימים ב-${ENV_FILE}
ולא יוצרת מחדש תוכן שנערך או נמחק.
──────────────────────────────────────────────`);
}

void main().catch(reportBootstrapError);
