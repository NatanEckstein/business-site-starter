/**
 * Which remote origins the Next image optimiser may fetch from.
 *
 * The optimiser fetches whatever this allows and re-serves it from the site's
 * own domain, so a wildcard host turns every deployment into an open image
 * proxy: anyone can point `/_next/image?url=…` at any server and have the
 * client's site pay for the traffic and vouch for the content.
 *
 * Uploads are served either from this origin (`/api/media/file/…`, which needs
 * no entry at all) or from the configured public bucket. That bucket is the
 * only remote host a site legitimately loads an image from, so it is the only
 * one allowed — and when no bucket is configured, none is.
 *
 * Plain JavaScript because `next.config.mjs` is evaluated before any TypeScript
 * is compiled.
 */

/**
 * @param {string | undefined} publicBaseUrl value of S3_PUBLIC_BASE_URL
 * @returns {Array<{ protocol: string, hostname: string, port?: string, pathname: string }>}
 */
export function allowedImageHosts(publicBaseUrl) {
  const base = publicBaseUrl?.trim();
  if (!base) return [];
  try {
    const url = new URL(base);
    return [{
      protocol: url.protocol.replace(':', ''),
      hostname: url.hostname,
      // Always named: an omitted port is a wildcard to Next (any port on the host).
      port: url.port,
      pathname: `${url.pathname.replace(/\/$/, '')}/**`,
    }];
  } catch {
    // A malformed value is reported properly by `npm run env:check`. Refusing
    // to widen the policy is the safe reading of it here.
    return [];
  }
}
