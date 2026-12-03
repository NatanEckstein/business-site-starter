/**
 * HOW AN UPLOADED FILE IS ALLOWED TO REACH A BROWSER.
 *
 * Uploads are validated by magic bytes and, for SVG, scanned for anything
 * active — but "we checked" is not a delivery policy. Two of the accepted types
 * are documents as much as they are files: an SVG is XML a browser executes,
 * and a PDF has its own scripting engine. Served inline from this origin, a
 * file that got past the scanner would run *as the site*, with access to
 * whatever the site's origin can reach.
 *
 * So the decision is made here, once, for every path that serves a stored
 * object: only the raster image formats are rendered inline. Everything else is
 * a download. A download is still perfectly usable — a linked PDF opens in the
 * viewer the visitor's browser or OS provides — it simply does not execute in
 * this origin.
 */

/**
 * The policy a stored object is served under.
 *
 * `sandbox` with no token gives the response a unique opaque origin and no
 * script, form or popup permission, so even a file that somehow arrives with an
 * executable type cannot act as this site. Applied by the edge proxy as well as
 * by the route, because the proxy sets the site-wide policy on every response
 * and would otherwise replace this one.
 */
export const MEDIA_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** True for paths served out of the media store. */
export function isMediaPath(pathname: string): boolean {
  return pathname.startsWith('/api/media/file/');
}

/** Types a browser renders as an image and never as a document. */
const INLINE_SAFE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']);

export function isInlineSafe(contentType: string): boolean {
  return INLINE_SAFE.has(contentType.split(';')[0]!.trim().toLowerCase());
}

/**
 * A filename safe to put inside a `Content-Disposition` header: no quote, no
 * newline, no path separator, nothing that could add a second header.
 */
export function safeDownloadName(key: string, contentType: string): string {
  const base = (key.split('/').pop() ?? '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
  if (base && /\.[A-Za-z0-9]{1,8}$/.test(base)) return base;
  const extension = contentType.includes('svg') ? 'svg' : contentType.includes('pdf') ? 'pdf' : 'bin';
  return `${base || 'file'}.${extension}`;
}

/**
 * Response headers for a stored object.
 *
 * `sandbox` in the per-response CSP is the second lock: even if a future change
 * made something executable inline, it would run with a null origin and no
 * script permission.
 */
export function mediaHeaders(params: {
  contentType: string;
  length: number;
  visibility: 'public' | 'private';
  key: string;
}): Record<string, string> {
  const inline = isInlineSafe(params.contentType);
  return {
    'content-type': params.contentType,
    'content-length': String(params.length),
    'cache-control': params.visibility === 'public' ? 'public, max-age=31536000, immutable' : 'private, no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': MEDIA_CSP,
    'cross-origin-resource-policy': 'same-origin',
    'content-disposition': inline
      ? 'inline'
      : `attachment; filename="${safeDownloadName(params.key, params.contentType)}"`,
  };
}
