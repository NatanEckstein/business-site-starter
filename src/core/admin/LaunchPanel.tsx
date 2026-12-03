'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAdmin } from './AdminProvider';
import { Icon } from './icons';
import type { Readiness } from '@core/content/readiness';

/**
 * "Ready to launch?" — the dashboard card for `@core/content/readiness`.
 *
 * Before launch it lists what is done and what is open, and offers the launch
 * button once nothing blocking is open. After launch it collapses to one line.
 * The server checks the same list again when the button is pressed.
 */
export function LaunchPanel({ readiness }: { readiness: Readiness }) {
  const router = useRouter();
  const { request, toast } = useAdmin();
  const [busy, setBusy] = useState(false);

  async function launch() {
    setBusy(true);
    const result = await request('/api/admin/v1/setup', { method: 'POST', body: JSON.stringify({ action: 'launch' }) });
    setBusy(false);
    if (result.ok) {
      toast('האתר הושק: מנועי חיפוש יכולים עכשיו לסרוק אותו.', 'success');
      router.refresh();
    } else {
      toast(result.error?.message ?? 'ההשקה נכשלה.', 'error');
    }
  }

  if (readiness.launched) {
    return (
      <section aria-labelledby="launch-heading" className="mb-6 flex items-center gap-3 rounded-lg border border-line bg-surface px-5 py-3">
        <Icon name="check" size={18} className="shrink-0 text-success" />
        <h2 id="launch-heading" className="text-sm font-semibold text-ink">האתר פתוח למנועי חיפוש.</h2>
        <Link href="/admin/settings?group=seo&field=noindexSite" className="ms-auto text-sm text-brand-700 underline underline-offset-4">
          הגדרות הופעה בגוגל
        </Link>
      </section>
    );
  }

  const open = readiness.checks.filter((check) => !check.ok);
  return (
    <section aria-labelledby="launch-heading" className="mb-6 rounded-lg border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="launch-heading" className="text-lg font-semibold text-ink">מוכנות להשקה</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-muted">
            האתר עדיין מוסתר ממנועי חיפוש. אפשר לערוך ולפרסם כרגיל; כשהפריטים החיוניים מוכנים, משיקים בלחיצה.
          </p>
        </div>
        <button
          type="button"
          onClick={launch}
          disabled={!readiness.ready || busy}
          className="rounded bg-brand-600 px-4 py-2.5 font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:text-ink-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
        >
          {busy ? 'משיק…' : 'השקת האתר'}
        </button>
      </div>
      <ul className="mt-4 divide-y divide-line">
        {readiness.checks.map((check) => (
          <li key={check.key} className="flex items-start gap-3 py-2.5">
            <Icon
              name={check.ok ? 'check' : check.blocking ? 'close' : 'question'}
              size={17}
              className={`mt-0.5 shrink-0 ${check.ok ? 'text-success' : check.blocking ? 'text-danger' : 'text-ink-muted'}`}
            />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink">
                {check.label}
                {!check.ok ? <span className="ms-2 text-xs font-normal text-ink-muted">{check.blocking ? '(חובה לפני השקה)' : '(מומלץ)'}</span> : null}
              </p>
              {!check.ok ? <p className="mt-0.5 text-sm leading-relaxed text-ink-soft">{check.detail}</p> : null}
            </div>
            {!check.ok && check.href ? (
              <Link href={check.href} className="shrink-0 text-sm font-semibold text-brand-700 hover:text-brand-800">לטיפול</Link>
            ) : null}
          </li>
        ))}
      </ul>
      {open.length === 0 ? <p className="mt-3 text-sm text-ink-soft">הכול מוכן.</p> : null}
    </section>
  );
}
