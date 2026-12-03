import Link from 'next/link';
import { Card, CardHeader } from './ui';

/**
 * "How the site gets built", on the dashboard until launch.
 *
 * The admin is where content is managed; the design lives in code. A new
 * owner does not know that, nor that there are two ways on from here: an AI
 * coding agent that designs the pages in code (recommended for a design of
 * the business's own), or the ready design, filled in here without any AI.
 * One card says both, with the next step of each a click away.
 */
export function BuildPathPanel({ guides, firstContent }: {
  /** Links to the guides on GitHub, where known; otherwise their paths are shown. */
  guides: { build: string | null; agent: string | null };
  /** The site's first content type in the admin's menu (the site decides which: the core names none). */
  firstContent: { href: string; label: string } | null;
}) {
  const guide = (href: string | null, path: string, label: string) => href
    ? <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 underline hover:text-brand-800">{label}</a>
    : <span>{label} (<span className="num" dir="ltr">{path}</span>)</span>;

  return (
    <Card className="mb-6">
      <CardHeader
        title="איך בונים את האתר"
        description="העיצוב – צבעים, גופנים ומבנה העמודים – נקבע בבנייה, בקוד. כאן מנהלים את מה שמשתנה: תוכן, תמונות, תפריטים ופרטי העסק."
      />
      <div className="grid gap-4 md:grid-cols-2">
        <section aria-labelledby="build-with-agent" className="rounded border border-line p-4">
          <h3 id="build-with-agent" className="font-semibold text-ink">עם סוכן AI (מומלץ לעיצוב משלכם)</h3>
          <p className="mt-1 text-sm text-ink-soft">
            הסוכן מראיין אתכם, מעצב את העמודים בקוד וכותב את התוכן. אתם עונים, מאשרים ובודקים.
          </p>
          <p className="mt-2 text-sm text-ink-soft">
            בזמן הבנייה, בקשו ממנו כל שינוי בתוכן במקום לשמור אותו כאן: מה שנשמר כאן נחשב לעריכה שלכם, והתוכן מהקוד לא ידרוס אותו.
          </p>
          <p className="mt-3 text-sm">{guide(guides.agent, 'docs/guides/ai-agent.md', 'איך מחברים סוכן')}</p>
        </section>
        <section aria-labelledby="build-without-ai" className="rounded border border-line p-4">
          <h3 id="build-without-ai" className="font-semibold text-ink">בלי AI, בעיצוב המוכן</h3>
          <p className="mt-1 text-sm text-ink-soft">ממלאים כאן, לפי הסדר:</p>
          <ol className="mt-1 list-decimal space-y-0.5 ps-5 text-sm text-ink">
            <li><Link href="/admin/setup" className="text-brand-700 underline hover:text-brand-800">הגדרת האתר</Link>: שם, יצירת קשר, הופעה בגוגל</li>
            <li>
              {firstContent
                ? <><Link href={firstContent.href} className="text-brand-700 underline hover:text-brand-800">{firstContent.label}</Link>, ואז שאר סוגי התוכן בתפריט</>
                : 'התוכן, לפי הסדר בתפריט'}
            </li>
            <li>מדיניות הפרטיות ותנאי השימוש, ופרסום</li>
            <li>רשימת ״מוכנות להשקה״ למעלה</li>
          </ol>
          <p className="mt-3 text-sm">{guide(guides.build, 'docs/guides/2-build.md', 'המדריך המלא')}</p>
        </section>
      </div>
    </Card>
  );
}
