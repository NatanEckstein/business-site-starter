import Link from 'next/link';
import { redirect } from 'next/navigation';
import { env } from '@core/env';
import { getSession } from '@core/auth/session';
import { isAuthorizedAdminEmail, isPasswordLoginEnabled } from '@core/auth/policy';
import { getSiteSettings } from '@core/content/settings';
import { Icon } from '@core/admin/icons';
import { firstValue } from '@core/api/params';
import { adminReturnPath } from '@core/security/redirect';
import { SubmitButton } from '@core/admin/SubmitButton';
import { FreshDocument } from '@core/admin/SessionGuards';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'כניסה לניהול', robots: { index: false, follow: false } };

const ERRORS: Record<string, string> = {
  not_allowed: 'החשבון הזה אינו מורשה לניהול האתר. פנה למי שמתחזק את האתר כדי להוסיף אותו.',
  failed: 'ההתחברות לא הושלמה. נסה שוב.',
  bad_credentials: 'הפרטים שהוזנו אינם נכונים.',
  rate_limited: 'יותר מדי ניסיונות התחברות. נסה שוב בעוד כמה דקות.',
  google_not_configured: 'התחברות Google אינה מוגדרת בשרת. פנה למי שמתחזק את האתר.',
  invalid_request: 'הבקשה אינה תקינה. נסה להיכנס שוב.',
  server_error: 'ההתחברות לא הושלמה בגלל תקלה בשרת. נסה שוב בעוד רגע, ואם זה חוזר פנה למי שמתחזק את האתר.',
  cross_origin: 'הבקשה נחסמה כי לא נשלחה מדף באתר עצמו. רענן את הדף ונסה שוב.',
  signout_incomplete: 'יצאת מהמערכת בדפדפן הזה, אבל השרת לא הצליח לבטל את ההתחברות. אם עבדת במחשב משותף, פנה למי שמתחזק את האתר.',
};

/** The message for an `?error=` code, or the generic one. Never a property the object inherits. */
function errorMessage(code: string | undefined): string | null {
  if (!code) return null;
  return Object.hasOwn(ERRORS, code) ? ERRORS[code]! : ERRORS.failed!;
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await getSession();
  // A session whose address was since removed from ADMIN_EMAILS is not signed
  // in: the panel would send it straight back here, and the two pages would
  // redirect to each other forever. It sees the form, with the reason.
  const authorized = Boolean(session && isAuthorizedAdminEmail(session.adminEmail));
  const params = await searchParams;
  const redirectTo = adminReturnPath(firstValue(params.redirectTo));
  // Already signed in — in another tab, say — so straight on to where this
  // sign-in was meant to lead, not to the dashboard.
  if (authorized) redirect(redirectTo);

  const settings = await getSiteSettings();
  const error = session && !authorized ? ERRORS.not_allowed : errorMessage(firstValue(params.error));
  const signedOut = !error && firstValue(params.signed_out) === '1';
  // Shown to anyone, like the Google notice below: without these the only
  // answer to a misconfigured deployment is "the details are wrong", forever.
  const noAdmins = env.adminEmails.length === 0;
  const brokenPasswordHash = !env.isProd && env.passwordHashMalformed;

  return (
    <main id="main" className="flex min-h-dvh items-center justify-center bg-surface-alt px-5 py-12">
      <FreshDocument />
      <div className="w-full max-w-sm">
        <div className="rounded-lg border border-line bg-surface p-7">
          <h1 className="text-xl font-bold text-ink">כניסה לניהול</h1>
          <p className="mt-1.5 text-sm text-ink-muted">{settings.business?.name}</p>

          {error ? (
            <p role="alert" className="mt-5 rounded border border-danger/30 bg-danger/5 px-3.5 py-3 text-sm text-danger">
              {error}
            </p>
          ) : null}

          {signedOut ? (
            <p role="status" className="mt-5 rounded border border-success/30 bg-success/5 px-3.5 py-3 text-sm text-success">
              יצאת מהמערכת. כדי להמשיך לעבוד, היכנס שוב.
            </p>
          ) : null}

          {noAdmins ? (
            <p className="mt-5 rounded border border-warning/30 bg-warning/5 px-3.5 py-3 text-sm">
              לא הוגדרה אף כתובת מנהל (ADMIN_EMAILS), ולכן אי אפשר להיכנס לניהול. פנה למי שמתחזק את האתר.
            </p>
          ) : null}

          {brokenPasswordHash ? (
            <p className="mt-5 rounded border border-warning/30 bg-warning/5 px-3.5 py-3 text-sm">
              הכניסה בסיסמה כבויה: הערך של ADMIN_PASSWORD_HASH אינו תקין. הפק אותו מחדש עם npm run hash:password.
            </p>
          ) : null}

          {env.googleConfigured ? (
            <a
              href={`/api/auth/google/start?redirectTo=${encodeURIComponent(redirectTo)}`}
              className="mt-6 flex w-full items-center justify-center gap-2.5 rounded border border-line-strong bg-surface px-4 py-3 font-semibold text-ink transition-colors hover:border-brand-400"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
                <path fill="#4285F4" d="M23 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.2a5.3 5.3 0 0 1-2.3 3.5v2.9h3.7c2.2-2 3.4-5 3.4-8.6Z" />
                <path fill="#34A853" d="M12 24c3.1 0 5.7-1 7.6-2.8l-3.7-2.9c-1 .7-2.3 1.1-3.9 1.1-3 0-5.5-2-6.4-4.7H1.8v3C3.7 21.4 7.6 24 12 24Z" />
                <path fill="#FBBC05" d="M5.6 14.7a7.2 7.2 0 0 1 0-4.6v-3H1.8a12 12 0 0 0 0 10.6l3.8-3Z" />
                <path fill="#EA4335" d="M12 4.8c1.7 0 3.2.6 4.4 1.7l3.3-3.3C17.7 1.2 15.1 0 12 0 7.6 0 3.7 2.6 1.8 6.1l3.8 3C6.5 6.7 9 4.8 12 4.8Z" />
              </svg>
              המשך עם Google
            </a>
          ) : (
            <p className="mt-6 rounded border border-warning/30 bg-warning/5 px-3.5 py-3 text-sm">
              הכניסה עם Google עוד לא הוגדרה באתר הזה. מי שמקים את האתר מגדיר אותה בהגדרות האירוח (GOOGLE_CLIENT_ID ו-GOOGLE_CLIENT_SECRET).
            </p>
          )}

          {isPasswordLoginEnabled() ? (
            <form action="/api/auth/password" method="post" className="mt-6 space-y-3 border-t border-line pt-6">
              <input type="hidden" name="redirectTo" value={redirectTo} />
              <p className="rounded bg-surface-alt px-3 py-2 text-xs text-ink-muted">
                כניסה עם סיסמה זמינה רק בסביבות פיתוח ותצוגה מקדימה, ונחסמת אוטומטית בפרודקשן.
              </p>
              <div>
                <label htmlFor="email" className="mb-1 block text-sm font-medium">מייל</label>
                <input id="email" name="email" type="email" required dir="ltr"
                  className="w-full rounded border border-line-strong px-3 py-2 text-start text-sm" />
              </div>
              <div>
                <label htmlFor="password" className="mb-1 block text-sm font-medium">סיסמה</label>
                <input id="password" name="password" type="password" required dir="ltr"
                  className="w-full rounded border border-line-strong px-3 py-2 text-start text-sm" />
              </div>
              <SubmitButton pendingLabel="מתחבר…" className="w-full rounded bg-ink px-4 py-2.5 text-sm font-semibold text-white aria-disabled:opacity-70">
                כניסה
              </SubmitButton>
            </form>
          ) : null}
        </div>

        <p className="mt-4 text-center text-sm text-ink-muted">
          <Link href="/" className="inline-flex items-center gap-1.5 hover:text-ink">
            <Icon name="chevron" size={14} className="rotate-180" />
            חזרה לאתר
          </Link>
        </p>
      </div>
    </main>
  );
}
