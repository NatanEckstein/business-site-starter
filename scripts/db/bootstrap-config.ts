import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';

export type SetupEnvironment = 'development' | 'preview' | 'production';

export interface BootstrapConfig {
  publicUrl: string;
  publicToken?: string;
  adminUrl: string;
  adminToken?: string;
  /** APP_ENV: the environment these databases belong to. */
  environment: SetupEnvironment;
  /** CONFIRM_ADOPT: the environment the operator confirmed adopting unstamped, non-empty databases into. */
  adopt: string | null;
}

/**
 * A problem the operator can act on, worded for them. Its message never holds
 * a URL or a token, so it is printed as it is; anything else is reduced to a
 * generic line (`reportBootstrapError`), because a driver error can carry both.
 */
export class SetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SetupError';
  }
}

function value(name: string): string {
  let v = (process.env[name] ?? '').trim();
  if (v.startsWith(`${name}=`)) v = v.slice(name.length + 1).trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1).trim();
  return v;
}

const ENVIRONMENTS: readonly SetupEnvironment[] = ['development', 'preview', 'production'];

function urlProblem(url: string, name: string, remoteOnly: boolean): string | null {
  if (!url) return `${name} חסר: כתובת המסד אצל הספק (libsql://…). ההוראות: docs/DEPLOY.md.`;
  if (!/^(file:|libsql:\/\/|https:\/\/|wss:\/\/)/.test(url)) return `${name}: כתובת libSQL/SQLite לא נתמכת (צריכה להתחיל ב-libsql://, https://, wss:// או file:).`;
  if (remoteOnly && url.startsWith('file:')) return `${name}: הריצה מוגדרת למסדים מרוחקים בלבד (BOOTSTRAP_REMOTE_ONLY=true, כמו ב-GitHub Actions), וזו כתובת של קובץ SQLite מקומי – לא המסד של האתר. בדקו שהגדרתם את הכתובת מהספק (libsql://…).`;
  if (/[?&]authToken=/i.test(url)) return `${name}: הטוקן כתוב בתוך הכתובת (?authToken=). הסירו אותו מהכתובת והגדירו אותו במשתנה הטוקן המתאים.`;
  return null;
}

/**
 * Reads and checks every setting a database setup needs, and reports all the
 * problems at once. This path deliberately does not import the application's
 * full environment: it needs database credentials only.
 */
export function readBootstrapConfig(): BootstrapConfig {
  const rawEnvironment = value('APP_ENV') || (process.env.NODE_ENV === 'production' ? 'production' : 'development');
  const problems: string[] = [];
  if (!(ENVIRONMENTS as readonly string[]).includes(rawEnvironment)) problems.push(`APP_ENV="${rawEnvironment}" אינו development, preview או production.`);
  const environment = ((ENVIRONMENTS as readonly string[]).includes(rawEnvironment) ? rawEnvironment : 'production') as SetupEnvironment;
  const local = environment === 'development';
  const remoteOnly = value('BOOTSTRAP_REMOTE_ONLY') === 'true';
  const publicUrl = value('CONTENT_DB_URL') || (local ? 'file:./.data/public.db' : '');
  const adminUrl = value('ADMIN_DB_URL') || (local ? 'file:./.data/admin.db' : '');
  for (const [url, name] of [[publicUrl, 'CONTENT_DB_URL'], [adminUrl, 'ADMIN_DB_URL']] as const) {
    const problem = urlProblem(url, name, remoteOnly);
    if (problem) problems.push(problem);
  }
  if (publicUrl && publicUrl === adminUrl) problems.push('CONTENT_DB_URL ו-ADMIN_DB_URL מפנים לאותו מסד. צריך שני מסדים נפרדים: אחד לתוכן שפורסם ואחד לניהול.');
  const publicToken = value('CONTENT_DB_WRITE_TOKEN') || undefined;
  const adminToken = value('ADMIN_DB_AUTH_TOKEN') || undefined;
  if (publicUrl && !publicUrl.startsWith('file:') && !publicToken) problems.push('CONTENT_DB_WRITE_TOKEN חסר: טוקן עם הרשאת כתיבה למסד התוכן (turso db tokens create <db>).');
  if (adminUrl && !adminUrl.startsWith('file:') && !adminToken) problems.push('ADMIN_DB_AUTH_TOKEN חסר: טוקן למסד הניהול (turso db tokens create <db>).');
  if (problems.length) throw new SetupError(`תצורת המסדים אינה תקינה; לא בוצע שום שינוי.\n${problems.map((problem) => `- ${problem}`).join('\n')}`);
  return { publicUrl, publicToken, adminUrl, adminToken, environment, adopt: value('CONFIRM_ADOPT') || null };
}

export function openBootstrapClient(url: string, authToken?: string): Client {
  if (url.startsWith('file:')) mkdirSync(path.dirname(path.resolve(url.slice(5))), { recursive: true });
  return createClient({ url, authToken });
}
