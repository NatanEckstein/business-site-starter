/**
 * Content-Security-Policy. A pure function with no server-only import so the
 * edge middleware can call it.
 *
 * Scripts are nonce-based with 'strict-dynamic' — that is where XSS risk
 * concentrates. Styles are held to the same nonce, with no 'unsafe-inline':
 * stylesheets come from this origin, a `<style>` element needs the request
 * nonce (`@core/security/NoncedStyle`), and a `style="…"` attribute is refused
 * outright — injected markup cannot restyle the page to overlay, hide or
 * imitate it. Request-time values go through `scopedStyle()` and images through
 * `@core/media/Image`; `docs/SECURITY.md` has the whole rule.
 *
 * Changing a style from script (`element.style.x = …`, CSSOM) is not affected:
 * the policy governs markup, and only trusted, nonced script runs here.
 *
 * `allowEval` is true only under `next dev`, whose Fast Refresh runtime needs
 * eval(). A production build never gets it.
 *
 * `nextDevTools` is the same kind of exception, for the same server: the `next
 * dev` overlay injects `<style>` elements it has no way to give a nonce. It
 * opens style *elements* only (`style-src-elem`); style attributes still fall
 * back to the strict `style-src`, so the mistake that matters — a `style={…}`
 * prop — is refused in development exactly as it is in production.
 */
export interface CspOptions {
  nonce: string;
  isProd: boolean;
  allowEval?: boolean;
  /** Let the `next dev` overlay style itself. Development server only. */
  nextDevTools?: boolean;
  /**
   * Add `upgrade-insecure-requests`. Defaults to `isProd`; the proxy also sets
   * it for a preview deployment served over https.
   */
  upgradeInsecureRequests?: boolean;
  /** Extra origins the site is allowed to talk to (a third-party script the developer adds). */
  connectSrc?: string[];
  scriptSrc?: string[];
  frameSrc?: string[];
  imgSrc?: string[];
}

export function buildCsp(options: CspOptions): string {
  const { nonce, isProd, allowEval = false } = options;
  const scriptSrc = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", 'https:', ...(options.scriptSrc ?? [])];
  if (allowEval) scriptSrc.push("'unsafe-eval'");

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'base-uri': ["'self'"],
    'object-src': ["'none'"],
    'frame-ancestors': ["'none'"],
    'form-action': ["'self'"],
    'script-src': scriptSrc,
    'style-src': ["'self'", `'nonce-${nonce}'`],
    ...(options.nextDevTools ? { 'style-src-elem': ["'self'", "'unsafe-inline'"] } : {}),
    'img-src': ["'self'", 'data:', 'blob:', 'https:', ...(options.imgSrc ?? [])],
    'font-src': ["'self'", 'data:'],
    'connect-src': ["'self'", ...(options.connectSrc ?? [])],
    'frame-src': options.frameSrc?.length ? options.frameSrc : ["'none'"],
    'manifest-src': ["'self'"],
    'worker-src': ["'self'", 'blob:'],
    'media-src': ["'self'", 'https:'],
  };

  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(' ')}`);
  if (options.upgradeInsecureRequests ?? isProd) parts.push('upgrade-insecure-requests');
  return parts.join('; ');
}

/**
 * How a response tells the browser to use https only.
 *
 *   preload — production: two years, subdomains, and eligible for the preload list;
 *   on      — a preview deployment whose canonical address is https. It is a real
 *             site, and the one where password login is on, so it gets HSTS too —
 *             without `preload`, which is a commitment for a whole domain;
 *   off     — everything else. HSTS on a developer's `localhost` would outlive the
 *             project and break every other local server in that browser.
 */
export type HstsPolicy = 'preload' | 'on' | 'off';

export function hstsPolicy(appEnv: string | undefined, siteUrl: string | undefined): HstsPolicy {
  if (appEnv === 'production') return 'preload';
  if (appEnv === 'preview' && (siteUrl ?? '').trim().startsWith('https://')) return 'on';
  return 'off';
}

/**
 * Headers applied to every response alongside the CSP. A boolean is read as
 * "production or not", which is what this took before preview had a policy.
 */
export function securityHeaders(hsts: HstsPolicy | boolean): Record<string, string> {
  const policy: HstsPolicy = hsts === true ? 'preload' : hsts === false ? 'off' : hsts;
  const headers: Record<string, string> = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'x-frame-options': 'DENY',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    'permissions-policy':
      'accelerometer=(), autoplay=(), camera=(), display-capture=(), encrypted-media=(), fullscreen=(self), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), usb=()',
  };
  if (policy !== 'off') {
    headers['strict-transport-security'] = `max-age=63072000; includeSubDomains${policy === 'preload' ? '; preload' : ''}`;
  }
  return headers;
}
