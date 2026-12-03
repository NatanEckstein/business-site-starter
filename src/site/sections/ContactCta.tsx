import { telHref } from '@core/util/phone';
import { getSiteSettings } from '@core/content/settings';
import { Container, ActionLink } from '@site/components/primitives';
import { Icon } from '@site/components/Icon';

/**
 * Closing invitation.
 *
 * One per page, at the end, where a reader who is convinced looks for the next
 * step. Repeating the same call to action between every section reads as
 * nagging and measurably converts worse.
 */
export async function ContactCta({ title, body, href = '/contact' }: {
  title?: string;
  body?: string;
  href?: string;
}) {
  const settings = await getSiteSettings();
  const contact = settings.contact ?? {};
  const heading = title || 'נדבר?';

  return (
    <section className="bg-brand-900 py-14 text-ink-inverse">
      <Container className="flex flex-col items-start justify-between gap-8 md:flex-row md:items-center">
        <div className="max-w-xl">
          <h2 className="text-3xl text-white">{heading}</h2>
          {body ? <p className="mt-3 text-lg leading-relaxed text-white/80">{body}</p> : null}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <ActionLink
            href={href}
           
            className="!bg-white !text-brand-900 hover:!bg-brand-50"
          >
            השאירו פרטים
          </ActionLink>
          {telHref(contact.phone) ? (
            <a
              href={telHref(contact.phone)!}
             
              className="inline-flex items-center gap-2 rounded border border-white/30 px-5 py-3 font-semibold text-white transition-colors hover:border-white/60"
            >
              <Icon name="phone" />
              <span dir="ltr">{contact.phoneDisplay || contact.phone}</span>
            </a>
          ) : null}
        </div>
      </Container>
    </section>
  );
}
