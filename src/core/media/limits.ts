/**
 * How large a file the admin accepts, and how it says so.
 *
 * An upload through the admin sends the file in one request. Vercel refuses a
 * request body over 4.5 MB itself (`FUNCTION_PAYLOAD_TOO_LARGE`), before the
 * site sees it, so a limit above that was a promise production could not
 * keep: a 6 MB photo was refused by the platform, not by the site. The admin
 * accepts 4 MB, which leaves room for the form around the file, on every host,
 * so the limit someone sees on their computer is the one the live site keeps.
 * The library and the picker say it and check it before sending; the upload
 * route enforces it.
 *
 * Files declared in code (`mediaFile()`) are never sent in a request; they keep
 * the general ceiling, `MAX_UPLOAD_BYTES` in `./upload-guard`.
 *
 * No server imports: the admin's client components read this module.
 */

export const MAX_ADMIN_UPLOAD_BYTES = 4 * 1024 * 1024;

/** The limit as the admin writes it. */
export const ADMIN_UPLOAD_LIMIT_LABEL = `${MAX_ADMIN_UPLOAD_BYTES / 1024 / 1024}MB`;

/** What the admin says when a file is over the limit. */
export const ADMIN_UPLOAD_TOO_LARGE = `הקובץ גדול מ-${ADMIN_UPLOAD_LIMIT_LABEL}, ולכן אי אפשר להעלות אותו. `
  + 'הקטינו אותו ונסו שוב: לתמונה באתר מספיק רוחב של כ-2,000 פיקסלים.';

/** Null when a file of this size may be uploaded through the admin, else what to say. */
export function adminUploadProblem(size: number): string | null {
  return size > MAX_ADMIN_UPLOAD_BYTES ? ADMIN_UPLOAD_TOO_LARGE : null;
}
