/**
 * ALT TEXT: MEANINGFUL OR DECORATIVE.
 *
 * An image either carries information — then it needs a description for
 * anyone who cannot see it — or it only decorates, and then its alt text is
 * empty (`alt=""`) so a screen reader skips it. The owner makes that choice
 * when uploading or editing an image.
 *
 * The choice is the image's default, not its meaning everywhere: the same
 * picture can be decoration in one place (a small thumbnail beside the title
 * it illustrates) and information in another (the top of its own page). A
 * place that is decorative by design says so itself — `SiteImage`'s
 * `decorative` — and hides the description there. So a description never
 * hurts; a missing one does wherever the image means something. When in
 * doubt, describe it.
 *
 * Plain functions with no server imports: the admin screens, the media
 * service and the tests all apply the same rule.
 */

export type ImagePurpose = 'meaningful' | 'decorative';

export interface AltState {
  mimeType: string;
  alt: string;
  decorative: boolean;
}

export function isImageMime(mimeType: string): boolean {
  return mimeType.startsWith('image/');
}

/** An image whose description is still missing: not described, and not marked decorative. */
export function missingAltText(item: AltState): boolean {
  return isImageMime(item.mimeType) && !item.decorative && !item.alt.trim();
}

/** The choice an item currently shows. An image never decided is treated as meaningful. */
export function purposeOf(item: Pick<AltState, 'decorative'>): ImagePurpose {
  return item.decorative ? 'decorative' : 'meaningful';
}

/**
 * The values to store for an image: a decorative image keeps no alt text, so
 * nothing can be announced for it by mistake. Documents are never decorative.
 */
export function altFields(mimeType: string, purpose: ImagePurpose, alt: string): { alt: string; decorative: boolean } {
  const decorative = isImageMime(mimeType) && purpose === 'decorative';
  return { alt: decorative ? '' : alt.trim().slice(0, ALT_MAX_LENGTH), decorative };
}

export const ALT_MAX_LENGTH = 300;

/**
 * What stops an image from being saved, in Hebrew, or '' when it may be.
 * A meaningful image needs a description; a decorative one needs none.
 */
export function altTextError(purpose: ImagePurpose, alt: string): string {
  if (purpose === 'decorative') return '';
  if (!alt.trim()) return 'לתמונה בעלת משמעות נדרש תיאור חלופי. אם היא רק מעצבת את הדף, בחרו "תמונה קישוטית".';
  return '';
}
