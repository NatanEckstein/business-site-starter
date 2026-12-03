import { notFound } from 'next/navigation';
import { getSubmission } from '@core/forms/service';
import { getForm } from '@core/forms/registry';
import { presentSubmission, REMOVED_FIELD_NOTE } from '@core/forms/present';
import { PageHeader, Card, CardHeader, Badge } from '@core/admin/ui';
import { SubmissionActions } from '@core/admin/SubmissionActions';
import { requireAdmin } from '@core/auth/require-admin';
import { notificationStatus, type NotificationStatus } from '@core/integrations/notifications';
import { isQuotaError, isThrottledError } from '@core/integrations/email-recipients';
import { env } from '@core/env';

export const dynamic = 'force-dynamic';

export default async function SubmissionPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const submission = await getSubmission(id);
  if (!submission) notFound();

  const form = getForm(submission.formKey);
  const delivery = await notificationStatus(submission.id).catch(() => null);
  // Labels from the form as it is now; a field it no longer has keeps its
  // stored name and says so, and its value is still shown.
  const fields = presentSubmission(form, submission.data);
  const values = Object.entries(submission.data);
  const email = values.find(([key, value]) =>
    /(email|mail|מייל|דוא.?ל)/i.test(key) && typeof value === 'string' && /^[^\s@?&#%=/\\:]+@[^\s@?&#%=/\\:]+\.[^\s@?&#%=/\\:]+$/.test(value),
  )?.[1] as string | undefined;
  const phone = values.find(([key, value]) =>
    /(phone|tel|mobile|whatsapp|טלפון|נייד|וואטסאפ)/i.test(key) && typeof value === 'string' && /\d{7}/.test(value.replace(/\D/g, '')),
  )?.[1] as string | undefined;

  return (
    <>
      <PageHeader
        title={submission.displayName || 'פנייה'}
        description={`התקבלה ב-${new Date(submission.createdAt).toLocaleString('he-IL')}`}
        breadcrumb={[{ label: 'ניהול', href: '/admin' }, { label: 'פניות', href: '/admin/inbox' }, { label: submission.displayName || 'פנייה' }]}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="פרטי הפנייה" />
            <dl className="divide-y divide-line">
              {fields.map((field) => (
                <div key={field.name} className="grid gap-1 py-2.5 sm:grid-cols-[10rem_1fr]">
                  <dt className="text-sm font-medium text-ink-muted">
                    {field.label}
                    {field.removed ? <span className="block text-xs font-normal">({REMOVED_FIELD_NOTE})</span> : null}
                  </dt>
                  <dd className="min-w-0 whitespace-pre-wrap leading-relaxed text-ink [overflow-wrap:anywhere]" dir="auto">
                    {field.empty ? '–' : field.kind === 'multiselect' && field.lines.length > 1 ? (
                      <ul className="list-disc ps-5">
                        {field.lines.map((line, index) => <li key={index}>{line}</li>)}
                      </ul>
                    ) : field.text}
                  </dd>
                </div>
              ))}
            </dl>
            {submission.consentMarketing ? (
              <p className="mt-3"><Badge tone="info">אישר/ה קבלת דיוור</Badge></p>
            ) : null}
          </Card>

          {submission.notes.length > 0 ? (
            <Card>
              <CardHeader title="הערות פנימיות" />
              <ul className="space-y-3">
                {submission.notes.map((note) => (
                  <li key={note.id} className="rounded bg-surface-alt px-3.5 py-2.5">
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink">{note.note}</p>
                    <p className="mt-1 text-xs text-ink-muted" dir="auto">
                      {note.authorEmail} · {new Date(note.createdAt).toLocaleString('he-IL')}
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="טיפול" />
            <SubmissionActions id={submission.id} status={submission.status} phone={phone} email={email} />
          </Card>

          <Card>
            <CardHeader title="פרטים נוספים" />
            <dl className="space-y-2 text-sm">
              <Row label="טופס" value={form?.label ?? submission.formKey} />
              <Row label="נשלח מהעמוד" value={submission.landingPage} ltr />
              <Row label="אופן השליחה" value={submission.submittedVia === 'form' ? 'בלי JavaScript (הדפדפן שלח את הטופס בעצמו)' : submission.submittedVia === 'script' ? 'מהטופס באתר' : ''} />
            </dl>
          </Card>

          <Card>
            <CardHeader title="התראה במייל" />
            <DeliveryStatus delivery={delivery} emailConfigured={env.emailConfigured} spam={submission.status === 'spam'} />
          </Card>
        </div>
      </div>
    </>
  );
}

function Row({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  if (!value) return null;
  return (
    <div className="flex items-start gap-2">
      <dt className="shrink-0 text-ink-muted">{label}:</dt>
      <dd className={`min-w-0 break-all text-ink ${ltr ? 'num' : ''}`} dir={ltr ? 'ltr' : 'auto'}>{value}</dd>
    </div>
  );
}

/**
 * Where the e-mail about this enquiry stands. The enquiry itself is in the
 * inbox whatever happens here: e-mail is a notification, never the record.
 */
function DeliveryStatus({ delivery, emailConfigured, spam }: { delivery: NotificationStatus | null; emailConfigured: boolean; spam: boolean }) {
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('he-IL') : '');
  if (!delivery) {
    return (
      <p className="text-sm leading-relaxed text-ink-soft">
        {spam ? 'לא נשלחה התראה: הפנייה סווגה כספאם.' : 'לא נשלחה התראה עבור הפנייה הזו.'}
      </p>
    );
  }
  if (delivery.status === 'skipped' || (!emailConfigured && delivery.status !== 'sent')) {
    return (
      <p className="text-sm leading-relaxed text-ink-soft">
        <Badge tone="neutral">לא מוגדר</Badge>{' '}
        שירות המייל לא הוגדר באתר, ולכן לא נשלחה התראה. הפנייה נשמרה כאן במלואה.
      </p>
    );
  }
  if (delivery.status === 'sent') {
    return <p className="text-sm text-ink-soft"><Badge tone="success">נשלחה</Badge> <span className="num">{when(delivery.sentAt)}</span></p>;
  }
  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-ink-soft">
      <p>
        <Badge tone="warning">{delivery.status === 'failed' ? 'השליחה נכשלה' : 'ממתינה לשליחה'}</Badge>{' '}
        {delivery.attempts > 0 ? <span>ניסיונות עד כה: <span className="num">{delivery.attempts}</span></span> : null}
      </p>
      {delivery.nextAttemptAt ? <p>ניסיון נוסף יתבצע אוטומטית אחרי <span className="num">{when(delivery.nextAttemptAt)}</span>.</p> : null}
      {isQuotaError(delivery.lastError) ? (
        <p>שירות המייל הגיע למכסת השליחה שלו. ההתראה תישלח אוטומטית כשהמכסה תתחדש.</p>
      ) : isThrottledError(delivery.lastError) ? (
        <p>שירות המייל ביקש להאט את קצב השליחה. ההתראה תישלח אוטומטית בניסיון הבא.</p>
      ) : null}
      {delivery.lastError ? <p className="text-xs text-ink-muted" dir="ltr">{delivery.lastError}</p> : null}
      <p>הפנייה עצמה נשמרה כאן ואינה תלויה בשליחת המייל.</p>
    </div>
  );
}
