'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAdmin } from './AdminProvider';
import { Callout, StatusDot } from './ui';

export interface DatabasePanelView {
  state: 'ready' | 'setup' | 'problem';
  environment: string | null;
  environmentLabel: string;
  steps: string[];
  problems: string[];
}

/**
 * The databases card on the System screen: where they stand, and — when they
 * need it — one button that prepares them (`src/core/db/prepare.ts`).
 */
export function DatabasePanel({ view }: { view: DatabasePanelView }) {
  const router = useRouter();
  const { request, toast } = useAdmin();
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<string[]>([]);

  async function prepare() {
    setRunning(true);
    const result = await request<{ ok: boolean; lines: string[]; error?: string }>('/api/admin/v1/system/databases', {
      method: 'POST', body: JSON.stringify({ environment: view.environment }),
    });
    setRunning(false);
    if (!result.ok || !result.data) {
      toast(result.error?.message ?? 'הפעולה נכשלה.', 'error');
      return;
    }
    setLines(result.data.lines);
    if (result.data.ok) toast('מסדי הנתונים מוכנים.', 'success');
    else toast(result.data.error ?? 'הפעולה נכשלה.', 'error');
    router.refresh();
  }

  if (view.state === 'ready') {
    return (
      <div className="flex items-start gap-3">
        <span className="mt-1.5"><StatusDot status="ok" /></span>
        <p className="text-sm text-ink-soft">
          מסדי הנתונים מוכנים ושייכים לסביבת {view.environmentLabel}. כשגרסה חדשה של הקוד תצריך עדכון מבנה, יופיע כאן כפתור.
        </p>
      </div>
    );
  }

  if (view.state === 'problem') {
    return (
      <Callout tone="danger" title="מסדי הנתונים צריכים בדיקה של מי שמתחזק את האתר">
        <ul className="list-disc space-y-1 ps-5">
          {view.problems.map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
        <p className="mt-2">לא בוצע שום שינוי. ההסבר המלא: docs/DEPLOY.md, ״מסדי הנתונים״.</p>
      </Callout>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-soft">
        האתר מחובר למסדי הנתונים של סביבת {view.environmentLabel}, אבל הם עוד לא הוכנו. לחיצה אחת עושה את זה:
      </p>
      <ul className="list-disc space-y-1 ps-5 text-sm text-ink">
        {view.steps.map((step) => <li key={step}>{step}</li>)}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void prepare()} disabled={running || !view.environment}
          className="rounded bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {running ? 'מכין…' : 'הכנת מסדי הנתונים'}
        </button>
        <p className="text-xs text-ink-muted">
          בטוח ללחוץ שוב: מה שכבר נעשה מדולג, ותוכן שכבר קיים לא נדרס. מסד ששייך לסביבה אחרת לא ישתנה.
        </p>
      </div>
      {lines.length ? (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-surface-alt p-3 text-xs text-ink-soft" dir="rtl">{lines.join('\n')}</pre>
      ) : null}
    </div>
  );
}
