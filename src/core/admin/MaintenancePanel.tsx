'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAdmin } from './AdminProvider';
import { Badge, StatusDot, type BadgeTone } from './ui';
import { cadence } from '@core/jobs/describe';

export interface MaintenanceStep { key: string; ok: boolean; ms: number; result?: unknown; error?: string }
export interface MaintenanceRun {
  id: string; source: string; sourceLabel: string; status: string; requestedBy: string;
  startedAt: string; finishedAt: string | null; durationMs: number; steps: MaintenanceStep[]; failedSteps: string[]; error: string;
}
export interface MaintenanceView {
  recent: MaintenanceRun[];
  lastSuccess: MaintenanceRun | null;
  config: { intervalMinutes: number; externalReady: boolean };
  assessment: { status: 'ok' | 'warn' | 'down'; detail: string; action?: string };
}

const RUN_STATUS: Record<string, { label: string; tone: BadgeTone }> = {
  ok: { label: 'הצליחה', tone: 'success' },
  failed: { label: 'נכשלה', tone: 'danger' },
  interrupted: { label: 'נקטעה', tone: 'danger' },
  running: { label: 'רצה עכשיו', tone: 'info' },
};

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '–';
}

/** What a step reports, in words: a count, or what was sent. */
function stepResult(step: MaintenanceStep): string {
  if (!step.ok) return step.error ?? 'נכשל';
  const value = step.result;
  if (typeof value === 'number') return value ? `${value.toLocaleString('he-IL')} נמחקו` : 'אין מה למחוק';
  if (value && typeof value === 'object') {
    const counts = value as Record<string, number>;
    const parts = [
      counts.sent ? `${counts.sent} נשלחו` : '',
      counts.failed ? `${counts.failed} נכשלו` : '',
      counts.skipped ? `${counts.skipped} דולגו` : '',
      counts.deferred ? `${counts.deferred} נדחו לריצה הבאה` : '',
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'אין מה לשלוח';
  }
  return 'הושלם';
}

export function MaintenancePanel({ view, siteUrl, stepLabels }: {
  view: MaintenanceView;
  siteUrl: string;
  stepLabels: Record<string, string>;
}) {
  const router = useRouter();
  const { request, toast } = useAdmin();
  const [running, setRunning] = useState(false);
  const base = siteUrl.replace(/\/$/, '');
  const { config, assessment } = view;

  async function runNow() {
    setRunning(true);
    const result = await request<{ status: string; run?: MaintenanceRun }>('/api/admin/v1/system/maintenance', { method: 'POST', body: '{}' });
    setRunning(false);
    if (!result.ok || !result.data) toast(result.error?.message ?? 'ההרצה נכשלה.', 'error');
    else if (result.data.status === 'skipped') toast('ריצת תחזוקה אחרת כבר מתבצעת. אפשר לרענן בעוד דקה ולראות את התוצאה.', 'info');
    else if (result.data.status === 'ok') toast('התחזוקה רצה בהצלחה.', 'success');
    else toast(result.data.run?.error || 'התחזוקה רצה, אבל חלק מהשלבים נכשלו.', 'error');
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <span className="mt-1.5"><StatusDot status={assessment.status} /></span>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink">{assessment.detail}</p>
          {assessment.action ? <p className="mt-1 text-sm leading-relaxed text-ink-soft">{assessment.action}</p> : null}
        </div>
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div><dt className="text-ink-muted">מי מפעיל אותה</dt><dd>שירות תזמון שקורא ל-/api/cron (ב-Vercel: vercel.json)</dd></div>
        <div><dt className="text-ink-muted">כל כמה זמן היא צפויה לרוץ</dt><dd>{cadence(config.intervalMinutes)}</dd></div>
        <div><dt className="text-ink-muted">סוד ההפעלה (CRON_SECRET)</dt><dd>{config.externalReady ? 'מוגדר בשרת' : 'לא מוגדר – התזמון לא יכול להפעיל את התחזוקה'}</dd></div>
        <div><dt className="text-ink-muted">הריצה המוצלחת האחרונה</dt><dd className="num">{view.lastSuccess ? `${when(view.lastSuccess.startedAt)} · ${view.lastSuccess.sourceLabel}` : 'עדיין לא הייתה'}</dd></div>
      </dl>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void runNow()} disabled={running}
          className="rounded bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {running ? 'מריץ…' : 'הרצת תחזוקה עכשיו'}
        </button>
        <p className="text-xs text-ink-muted">בטוח להריץ בכל רגע: נשלח רק מה שממתין, ונמחק רק מה שעבר את תקופת השמירה. הרצה ידנית אינה מחליפה תזמון.</p>
      </div>

      <section aria-labelledby="maintenance-runs">
        <h3 id="maintenance-runs" className="text-sm font-semibold text-ink">ריצות אחרונות</h3>
        {view.recent.length === 0 ? <p className="mt-2 text-sm text-ink-muted">עדיין לא נרשמה אף ריצה.</p> : (
          <ul className="mt-2 divide-y divide-line text-sm">
            {view.recent.map((run) => {
              const status = RUN_STATUS[run.status] ?? { label: run.status, tone: 'neutral' as const };
              return (
                <li key={run.id} className="py-2">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                      <span className="num text-xs text-ink-muted">{when(run.startedAt)}</span>
                      <Badge tone={status.tone}>{status.label}</Badge>
                      <span>{run.sourceLabel}{run.requestedBy ? ` · ${run.requestedBy}` : ''}</span>
                      {run.finishedAt ? <span className="num text-xs text-ink-muted">{(run.durationMs / 1000).toLocaleString('he-IL', { maximumFractionDigits: 1 })} שניות</span> : null}
                      {run.failedSteps.length ? <span className="text-xs text-danger">נכשלו: {run.failedSteps.join(', ')}</span> : null}
                    </summary>
                    {run.error ? <p className="mt-2 text-xs text-ink-soft">{run.error}</p> : null}
                    {run.steps.length ? (
                      <ul className="mt-2 space-y-1 text-xs">
                        {run.steps.map((step) => (
                          <li key={step.key} className="flex flex-wrap gap-x-2">
                            <span className={step.ok ? 'text-success' : 'text-danger'}>{step.ok ? '✓' : '✗'}</span>
                            <span className="text-ink">{stepLabels[step.key] ?? step.key}</span>
                            <span className="text-ink-muted" dir={step.ok ? undefined : 'ltr'}>{stepResult(step)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="maintenance-connect" className="rounded border border-line bg-surface-alt p-4 text-sm leading-relaxed">
        <h3 id="maintenance-connect" className="font-semibold text-ink">איך מחברים תזמון</h3>
        <p className="mt-1 text-ink-soft">
          את החיבור עושה מי שמתחזק את האתר, פעם אחת לכל אתר. ריצה כפולה מדלגת על עצמה, כך שתזמון כפול אינו מזיק.
          אחרי החיבור הריצה הראשונה מופיעה ברשימה למעלה.
        </p>
        <details className="mt-3" open>
          <summary className="cursor-pointer font-medium">Vercel – מוגדר כבר בתבנית</summary>
          <p className="mt-2">הקובץ <code dir="ltr">vercel.json</code> שבשורש המאגר מפעיל את התחזוקה פעם ביום. נשאר רק להגדיר <code dir="ltr">CRON_SECRET</code> במשתני הסביבה של הפרויקט ב-Vercel – Vercel שולח אותו לבד בכל הפעלה. בתוכנית בתשלום אפשר לתזמן לעיתים קרובות יותר (למשל <code dir="ltr">&quot;17 * * * *&quot;</code>) ולעדכן את <code dir="ltr">MAINTENANCE_INTERVAL_MINUTES</code> בהתאם.</p>
        </details>
        <details className="mt-2">
          <summary className="cursor-pointer font-medium">כל שירות תזמון אחר</summary>
          <p className="mt-2">בקשת GET או POST {cadence(config.intervalMinutes)} לכתובת:</p>
          <pre dir="ltr" className="mt-1 overflow-x-auto rounded border border-line bg-surface p-2 text-start text-xs">{`curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" ${base}/api/cron`}</pre>
          <p className="mt-1 text-xs text-ink-muted">תשובה 200 – הצלחה; 500 – חלק מהשלבים נכשלו (הפירוט בתשובה וכאן); 401 – הסוד שגוי או חסר בשרת. בדיקה בלי הרצה: הוספת <code dir="ltr">?check=1</code> לכתובת.</p>
        </details>
      </section>
    </div>
  );
}
