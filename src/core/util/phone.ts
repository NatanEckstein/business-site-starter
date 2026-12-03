/**
 * PHONE NUMBERS AS LINKS.
 *
 * A business owner types their number the way they say it out loud —
 * `050-123-4567`. `tel:` copes with that; `https://wa.me/` does not. WhatsApp
 * needs the number in full international form with no punctuation, and a number
 * that still carries the national trunk `0` resolves to nothing: the button is
 * there, it is clickable, and it opens a dead conversation.
 *
 * Every place that builds one of these links therefore goes through here, so
 * there is one answer to "what is this business's WhatsApp address" instead of
 * five slightly different ones.
 *
 * No `server-only` import: the same links are built in server components, in
 * the admin, and in the destination picker.
 */

/**
 * Dialling codes for the countries this base is realistically deployed in.
 *
 * Not a complete list, and deliberately so: an unknown country falls back to
 * "use the digits as given", which is correct for a number already written in
 * international form and is never worse than guessing. Adding a country here is
 * an engine change, not a client one.
 */
export const DIALLING_CODES: Record<string, string> = {
  IL: '972', US: '1', CA: '1', GB: '44', FR: '33', DE: '49', ES: '34', IT: '39',
  NL: '31', BE: '32', RU: '7', UA: '380', AU: '61', BR: '55', AR: '54', ZA: '27',
};

export const DEFAULT_COUNTRY = 'IL';

/**
 * Digits only, in international form.
 *
 * `+972 50-123-4567` → `972501234567`
 * `050-123-4567` (IL)  → `972501234567`
 * `00972501234567`     → `972501234567`
 *
 * Returns an empty string when there is nothing usable, so a caller can decide
 * not to render the link at all rather than render a broken one.
 */
export function toInternationalDigits(phone: string | null | undefined, countryCode = DEFAULT_COUNTRY): string {
  const raw = (phone ?? '').trim();
  if (!raw) return '';

  const explicit = raw.startsWith('+');
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';

  // `00` is the international prefix in most of the world; it means the country
  // code follows, exactly as `+` does.
  if (!explicit && digits.startsWith('00')) return digits.slice(2);
  if (explicit) return digits;

  const dialling = DIALLING_CODES[countryCode.trim().toUpperCase()];
  if (!dialling) return digits;
  if (digits.startsWith(dialling)) return digits;
  // A single leading zero is the national trunk prefix and is dropped when the
  // country code is added in front of it.
  if (digits.startsWith('0')) return `${dialling}${digits.replace(/^0+/, '')}`;
  return `${dialling}${digits}`;
}

/** `tel:` target. Keeps a leading `+` when the owner wrote one. */
export function telHref(phone: string | null | undefined): string | null {
  const raw = (phone ?? '').trim();
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  return cleaned && cleaned !== '+' ? `tel:${cleaned}` : null;
}

/**
 * A WhatsApp conversation link, or null when there is no usable number.
 *
 * Returning null rather than a `wa.me/` with nothing after it is the point: a
 * button that opens WhatsApp on an empty number looks like the site is broken,
 * and the owner has no way to tell from the admin that it is.
 */
export function whatsappHref(
  phone: string | null | undefined,
  message?: string | null,
  countryCode = DEFAULT_COUNTRY,
): string | null {
  const digits = toInternationalDigits(phone, countryCode);
  // A real number is at least a country code plus a subscriber number.
  if (digits.length < 8) return null;
  const text = (message ?? '').trim();
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
