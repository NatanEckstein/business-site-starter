import Link from 'next/link';
import type { SiteSettings } from '@site/settings';
import {
  builtInMeasures, formatStatementDate, performedChecks, statementContact, statementStatus, toolbarDescription,
} from '@site/accessibility-statement';

type Settings = Pick<SiteSettings, 'accessibility' | 'legal' | 'contact'>;

/** Paragraphs of a plain-text field, split on blank lines. Rendered as text, never as HTML. */
function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
}

/**
 * The assessment status, at the top of the statement: what has and has not
 * been checked is the first thing a reader of a statement wants to know.
 */
export function AccessibilityStatus({ settings }: { settings: Settings }) {
  const a11y = settings.accessibility;
  const status = statementStatus(a11y?.conformance);
  const reviewed = formatStatementDate(a11y?.lastReviewed);
  const reviewer = a11y?.reviewedBy?.trim();
  return (
    <section aria-labelledby="a11y-status-heading" className="mt-8 rounded-card border border-line bg-surface-alt p-5 sm:p-6">
      <h2 id="a11y-status-heading" className="text-sm font-semibold text-ink-muted">מצב הנגישות באתר</h2>
      <p className="mt-1.5 font-display text-xl font-bold text-ink">{status.title}</p>
      <p className="mt-2 leading-relaxed text-ink-soft">{status.text}</p>
      {reviewed ? (
        <p className="mt-3 text-sm text-ink-muted">
          הבדיקה האחרונה: <span className="num">{reviewed}</span>
          {reviewer ? <>, על ידי {reviewer}</> : null}
        </p>
      ) : null}
    </section>
  );
}

/**
 * Everything below the owner's own text: the measures built into the site,
 * the checks actually made, known limitations, physical access, who to
 * contact, and when the statement was last updated. A section with nothing to
 * say is left out rather than shown empty.
 */
export function AccessibilityStatementDetails({ settings, updatedAt }: {
  settings: Settings;
  /** When the statement page was last published, used when no update date was set. */
  updatedAt?: string;
}) {
  const a11y = settings.accessibility;
  const toolbar = a11y?.toolbar !== false;
  const checks = performedChecks(a11y?.checks);
  const limitations = paragraphs(a11y?.limitations ?? '');
  const physical = paragraphs(a11y?.physicalAccess ?? '');
  const contact = statementContact(settings);
  const updated = formatStatementDate(a11y?.statementUpdated) ?? formatStatementDate(updatedAt);

  return (
    <>
      <div className="prose-site mt-10 max-w-none">
        <h2>אמצעי הנגישות באתר</h2>
        <ul>
          {builtInMeasures(toolbar).map((item) => <li key={item}>{item}</li>)}
        </ul>
        {toolbar ? (
          <>
            <p>
              בפינת המסך יש כפתור <strong>התאמות נגישות</strong>, עם סמל של דמות בידיים פתוחות. דרכו אפשר:
            </p>
            <ul>
              {toolbarDescription(toolbar).map((item) => <li key={item}>{item}</li>)}
            </ul>
            <p>ההתאמות נשמרות בדפדפן שלכם בלבד, ונשארות בתוקף גם במעבר בין עמודים ובביקור הבא.</p>
          </>
        ) : null}
        <p>
          אפשר להיעזר גם בכלים של הדפדפן ושל מערכת ההפעלה: הגדלת התצוגה בקיצור המקשים{' '}
          <kbd dir="ltr">Ctrl +</kbd> (<kbd dir="ltr">⌘ +</kbd> במק), קורא מסך והגדרות הניגודיות של המכשיר.
        </p>

        {checks.length ? (
          <>
            <h2>מה נבדק</h2>
            <ul>
              {checks.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </>
        ) : null}

        {limitations.length ? (
          <>
            <h2>מגבלות ידועות</h2>
            {limitations.map((text) => <p key={text}>{text}</p>)}
          </>
        ) : null}

        {physical.length ? (
          <>
            <h2>נגישות במקום העסק</h2>
            {physical.map((text) => <p key={text}>{text}</p>)}
          </>
        ) : null}
      </div>

      <section aria-labelledby="a11y-contact-heading" className="mt-12 rounded-card border border-line bg-surface-alt p-5 sm:p-6">
        <h2 id="a11y-contact-heading" className="text-2xl">פרטי קשר לפניות נגישות</h2>
        <p className="mt-2 leading-relaxed text-ink-soft">
          נתקלתם בקושי באתר, או שאתם צריכים מידע בדרך נגישה אחרת? נשמח לשמוע ולעזור.
        </p>
        <ContactDetails contact={contact} />
        <p className="mt-4 text-sm leading-relaxed text-ink-muted">
          כדי שנוכל לעזור מהר, כדאי לציין באיזה עמוד נתקלתם בקושי, מה ניסיתם לעשות, ובאיזה דפדפן או טכנולוגיה מסייעת השתמשתם.
        </p>
      </section>

      {updated ? (
        <p className="mt-10 text-sm text-ink-muted">
          ההצהרה עודכנה לאחרונה: <span className="num">{updated}</span>
        </p>
      ) : null}
    </>
  );
}

function ContactDetails({ contact }: { contact: ReturnType<typeof statementContact> }) {
  if (contact.source === 'legacy') return <p className="mt-4 font-semibold text-ink">{contact.text}</p>;
  if (contact.source === 'form') {
    return (
      <p className="mt-4 text-ink">
        אפשר לפנות אלינו דרך{' '}
        <Link href="/contact" className="font-semibold text-brand-700 underline underline-offset-4">טופס יצירת הקשר</Link>.
      </p>
    );
  }
  return (
    <ul className="mt-4 space-y-2 text-ink">
      {contact.name ? <li><span className="font-semibold">אחראי/ת נגישות:</span> {contact.name}</li> : null}
      {contact.phone ? (
        <li>
          <span className="font-semibold">טלפון:</span>{' '}
          <a href={contact.phone.href} dir="ltr" className="text-brand-700 underline underline-offset-4">{contact.phone.display}</a>
        </li>
      ) : null}
      {contact.email ? (
        <li>
          <span className="font-semibold">מייל:</span>{' '}
          <a href={`mailto:${contact.email}`} dir="ltr" className="text-brand-700 underline underline-offset-4">{contact.email}</a>
        </li>
      ) : null}
      {!contact.phone && !contact.email ? (
        <li>
          אפשר לפנות גם דרך{' '}
          <Link href="/contact" className="font-semibold text-brand-700 underline underline-offset-4">טופס יצירת הקשר</Link>.
        </li>
      ) : null}
    </ul>
  );
}
