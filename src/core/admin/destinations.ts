import type { SiteSettings } from '@site/settings';
import { telHref, whatsappHref } from '@core/util/phone';

export interface ContactDestination {
  value: string;
  label: string;
  detail: string;
  kind: 'contact';
}

/**
 * CONTACT ACTIONS AS NAMED DESTINATIONS.
 *
 * A button that dials the business, opens WhatsApp or writes an e-mail needs a
 * `tel:` / `https://wa.me/` / `mailto:` address — values the owner already
 * entered once in Site Settings. Offering them by name removes the last reason
 * to type a scheme by hand, and a detail that was never filled in is simply not
 * offered, instead of producing a link that goes nowhere.
 */
export function contactDestinations(contact: Partial<SiteSettings['contact']> | undefined): ContactDestination[] {
  const options: ContactDestination[] = [];
  const tel = telHref(contact?.phone);
  const whatsapp = whatsappHref(contact?.whatsapp, undefined, contact?.countryCode);
  const email = (contact?.email ?? '').trim();

  if (tel) {
    options.push({
      value: tel,
      label: 'חיוג לטלפון של העסק',
      detail: (contact?.phoneDisplay ?? '').trim() || (contact?.phone ?? '').trim(),
      kind: 'contact',
    });
  }
  if (whatsapp) {
    options.push({
      value: whatsapp,
      label: 'פתיחת שיחת וואטסאפ עם העסק',
      detail: (contact?.whatsapp ?? '').trim(),
      kind: 'contact',
    });
  }
  if (email) {
    options.push({ value: `mailto:${email}`, label: 'שליחת מייל לעסק', detail: email, kind: 'contact' });
  }
  return options;
}
