import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { allowedImageHosts } from '../config/image-hosts.mjs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildCsp, securityHeaders } from '@core/security/csp';
import { cssDeclarations, isCspNonce, scopedCss, scopedStyle, styleElementText } from '@core/security/style';
import { NoncedStyle } from '@core/security/NoncedStyle';
import { issueCsrfToken, verifyCsrfToken } from '@core/security/csrf';
import { sanitizeHtml, renderMarkdown, safeHref, toPlainText, escapeHtml } from '@core/security/sanitize';
import {
  sealBytes, openBytes, hashPassword, verifyPassword, safeEqual, hashIp, fingerprint,
} from '@core/security/crypto';
import { checkUpload, sniffMime, svgIsSafe, imageDimensions } from '@core/media/upload-guard';
import { redact } from '@core/util/audit';

/**
 * Security boundaries. Each test here stands for a way a real site gets hurt:
 * stored XSS, a forged request, a leaked secret, an uploaded payload.
 */

describe('content security policy', () => {
  it('binds scripts to a nonce and forbids eval in production', () => {
    const csp = buildCsp({ nonce: 'abc123', isProd: true });
    expect(csp).toContain("'nonce-abc123'");
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  it('allows eval only for the local dev server', () => {
    expect(buildCsp({ nonce: 'n', isProd: false, allowEval: true })).toContain("'unsafe-eval'");
    expect(buildCsp({ nonce: 'n', isProd: false, allowEval: false })).not.toContain("'unsafe-eval'");
  });

  /**
   * Why: `style-src 'unsafe-inline'` lets injected
   * markup restyle the page — overlay a fake form, hide a warning, read
   * attribute values through selectors. Styles are held to the script nonce.
   */
  it('holds styles to the request nonce, with no unsafe-inline in production or preview', () => {
    for (const options of [
      { nonce: 'abc123', isProd: true },
      { nonce: 'abc123', isProd: false, allowEval: true },
      { nonce: 'abc123', isProd: false, upgradeInsecureRequests: true },
    ]) {
      const csp = buildCsp(options);
      const styleSrc = csp.split('; ').find((directive) => directive.startsWith('style-src '));
      expect(styleSrc).toBe("style-src 'self' 'nonce-abc123'");
      expect(csp).not.toContain("'unsafe-inline'");
      expect(csp).not.toContain("'unsafe-hashes'");
    }
  });

  /**
   * `next dev` only: Next's overlay injects style elements it cannot nonce.
   * Style attributes keep falling back to the strict `style-src`, so a
   * `style={…}` prop is refused in development too.
   */
  it('opens style elements, never style attributes, for the next dev overlay', () => {
    const directives = buildCsp({ nonce: 'abc123', isProd: false, allowEval: true, nextDevTools: true }).split('; ');
    expect(directives).toContain("style-src-elem 'self' 'unsafe-inline'");
    expect(directives).toContain("style-src 'self' 'nonce-abc123'");
    expect(directives.some((d) => d.startsWith('style-src-attr'))).toBe(false);
    const proxy = readFileSync('src/proxy.ts', 'utf8');
    expect(proxy).toContain('nextDevTools: isDevServer');
    expect(proxy).toContain("const isDevServer = process.env.NODE_ENV !== 'production'");
  });

  it('keeps scripts on the nonce with strict-dynamic after the style change', () => {
    const scriptSrc = buildCsp({ nonce: 'n0nce', isProd: true }).split('; ').find((d) => d.startsWith('script-src '));
    expect(scriptSrc).toBe("script-src 'self' 'nonce-n0nce' 'strict-dynamic' https:");
  });

  it('sends HSTS only in production', () => {
    expect(securityHeaders(true)['strict-transport-security']).toContain('max-age=');
    expect(securityHeaders(false)['strict-transport-security']).toBeUndefined();
    expect(securityHeaders(false)['x-content-type-options']).toBe('nosniff');
  });
});

describe('styles under the CSP', () => {
  it('writes a style object the way React would', () => {
    expect(cssDeclarations({ backgroundColor: 'red', marginTop: 8, opacity: 0.5, zIndex: 3, lineHeight: 1.4 }))
      .toBe('background-color:red;margin-top:8px;opacity:0.5;z-index:3;line-height:1.4');
    expect(cssDeclarations({ WebkitLineClamp: 2, msFlex: 1 })).toBe('-webkit-line-clamp:2;-ms-flex:1');
    expect(cssDeclarations({ '--accent': '#0a7', width: 0, 'grid-template-columns': 'repeat(3, minmax(0, 1fr))' }))
      .toBe('--accent:#0a7;width:0;grid-template-columns:repeat(3, minmax(0, 1fr))');
    expect(cssDeclarations({ height: undefined, color: null, display: false, top: '' })).toBe('');
  });

  it('keeps the values real designs use', () => {
    expect(cssDeclarations({
      fontFamily: '"Heebo", sans-serif',
      backgroundImage: 'url("/api/media/file/public/a.jpg"), linear-gradient(to bottom, rgb(0 0 0 / 0.4), transparent)',
      animationDelay: '120ms',
      width: 'calc(100% - 2rem)',
      color: 'rgb(var(--c-brand-600) / 0.8)',
    }).split(';')).toHaveLength(5);
  });

  it.each([
    ['ending the declaration', 'red; background: url(https://evil.test/x)'],
    ['ending the rule', 'red}body{display:none'],
    ['opening a rule', 'red{'],
    ['closing the style element', 'red</style><script>alert(1)</script>'],
    ['a comment that swallows the sheet', 'red/*'],
    ['an escape sequence', '\\7d body{display:none}'],
    ['a newline', 'red\n}'],
    ['an unterminated string', '"Heebo'],
    ['an unbalanced parenthesis', 'url(x'],
    ['a stray closing parenthesis', 'x) y('],
  ])('drops a value %s rather than repairing it', (_label, value) => {
    expect(cssDeclarations({ color: value, width: '10px' })).toBe('width:10px');
  });

  it('drops property names that are not property names', () => {
    expect(cssDeclarations({ 'color;x': 'red', 'a b': 'red', '--ok': '1', '-x': 'red', '': 'red' })).toBe('--ok:1');
  });

  it('gives the same declarations the same class, and different ones a different class', () => {
    const a = scopedStyle({ height: '42%' });
    expect(a.className).toMatch(/^ds-[a-z0-9]+$/);
    expect(a.css).toBe(`.${a.className}{height:42%}`);
    expect(scopedStyle({ height: '42%' })).toEqual(a);
    expect(scopedStyle({ height: '43%' }).className).not.toBe(a.className);
    expect(scopedStyle({ height: 'red;}' })).toEqual({ className: '', css: '' });
  });

  it('emits each rule once', () => {
    const a = scopedStyle({ height: '10%' });
    const b = scopedStyle({ height: '20%' });
    expect(scopedCss([a, b, a, null, false, scopedStyle({})])).toBe(`${a.css}\n${b.css}`);
  });

  it('cannot close the style element it is written into', () => {
    const text = styleElementText('.a{content:"</style><script>alert(1)</script>"}');
    expect(text).not.toMatch(/<\/style/i);
    expect(text).not.toContain('<');
  });

  it('renders a style element with the nonce on the server, and nothing for no CSS', () => {
    const html = renderToStaticMarkup(createElement(NoncedStyle, { css: '.a{color:red}', nonce: 'abc123==' }));
    expect(html).toBe('<style nonce="abc123==">.a{color:red}</style>');
    expect(renderToStaticMarkup(createElement(NoncedStyle, { css: '', nonce: 'abc' }))).toBe('');
    expect(renderToStaticMarkup(createElement(NoncedStyle, { css: '.a{}', nonce: '"><script>' }))).toBe('<style>.a{}</style>');
  });

  it('recognises a nonce and nothing else', () => {
    expect(isCspNonce('nXeJpNl/aPIZ6mqi1c+zSg==')).toBe(true);
    expect(isCspNonce('a"b')).toBe(false);
    expect(isCspNonce('')).toBe(false);
    expect(isCspNonce(undefined)).toBe(false);
    expect(isCspNonce('a'.repeat(200))).toBe(false);
  });
});

describe('CSRF tokens', () => {
  it('accepts a token only for the context it was issued for', () => {
    const token = issueCsrfToken('session-a');
    expect(verifyCsrfToken(token, 'session-a')).toBe(true);
    expect(verifyCsrfToken(token, 'session-b')).toBe(false);
  });

  it('rejects a tampered signature, a malformed token and an expired one', () => {
    const token = issueCsrfToken('s');
    expect(verifyCsrfToken(`${token}x`, 's')).toBe(false);
    expect(verifyCsrfToken('garbage', 's')).toBe(false);
    expect(verifyCsrfToken(null, 's')).toBe(false);
    expect(verifyCsrfToken(token, 's', -1)).toBe(false);
  });
});

describe('HTML sanitisation', () => {
  const payloads = [
    '<script>alert(1)</script>',
    '<img src=x onerror="alert(1)">',
    '<iframe src="https://evil.test"></iframe>',
    '<a href="javascript:alert(1)">x</a>',
    '<svg><script>alert(1)</script></svg>',
    '<style>body{display:none}</style>',
    '<object data="evil.swf"></object>',
    '<form action="https://evil.test"><input name="p"></form>',
  ];

  it.each(payloads)('neutralises %s', (payload) => {
    const clean = sanitizeHtml(payload);
    expect(clean).not.toMatch(/<script|<iframe|<object|<style|onerror=|javascript:/i);
  });

  it('keeps legitimate formatting and direction attributes', () => {
    const clean = sanitizeHtml('<p dir="rtl">שלום <strong>עולם</strong> <a href="/x">קישור</a></p>');
    expect(clean).toContain('<strong>');
    expect(clean).toContain('dir="rtl"');
    expect(clean).toContain('href="/x"');
  });

  it('marks external links safe and leaves internal ones alone', () => {
    expect(sanitizeHtml('<a href="https://other.test">x</a>')).toContain('rel="nofollow noopener noreferrer"');
    expect(sanitizeHtml('<a href="/internal">x</a>')).not.toContain('target="_blank"');
  });

  it('renders Markdown through the same filter', () => {
    const html = renderMarkdown('# כותרת\n\n<script>alert(1)</script>\n\n**מודגש**');
    expect(html).toContain('<strong>');
    expect(html).not.toContain('<script');
  });

  it('links a bare address joined to a Hebrew prefix, without the prefix', () => {
    expect(renderMarkdown('בקרו ב-www.example.co.il.')).toContain('ב-<a href="http://www.example.co.il" rel="nofollow noopener noreferrer" target="_blank">www.example.co.il</a>.');
    expect(renderMarkdown('בקרו ב־www.example.co.il')).toContain('ב־<a href="http://www.example.co.il"');
    expect(renderMarkdown('כתבו ל-info@example.co.il')).toContain('ל-<a href="mailto:info@example.co.il">info@example.co.il</a>');
    // GFM's own rules everywhere else: not after a Latin letter, not inside a link or code.
    expect(renderMarkdown('x-www.example.com')).not.toContain('<a');
    expect(renderMarkdown('[ב-www.example.co.il](/contact)')).toContain('<a href="/contact">ב-www.example.co.il</a>');
    expect(renderMarkdown('`ב-www.example.co.il`')).toContain('<code>ב-www.example.co.il</code>');
  });

  it('reduces rich text to plain text for meta descriptions', () => {
    expect(toPlainText('<p>שלום   <b>עולם</b></p>')).toBe('שלום עולם');
    expect(toPlainText('אחת שתיים שלוש', 8)).toBe('אחת שתי…');
  });

  it('escapes interpolated values', () => {
    expect(escapeHtml('<b>&"')).toBe('&lt;b&gt;&amp;&quot;');
  });
});

describe('link safety', () => {
  it.each(['javascript:alert(1)', 'data:text/html,<script>', '//evil.test', 'vbscript:x'])(
    'rejects %s', (href) => expect(safeHref(href)).toBeNull(),
  );

  it.each(['/about', 'https://ok.test', 'mailto:a@b.com', 'tel:+972501234567', '#section'])(
    'allows %s', (href) => expect(safeHref(href)).toBe(href),
  );
});

describe('values sealed for the browser', () => {
  it('round-trip for their purpose only, and fail on tampering', () => {
    const sealed = sealBytes(Buffer.from('סוד-סופר-חשוב'), 'form-result');
    expect(sealed).not.toContain('סוד');
    expect(openBytes(sealed, 'form-result')?.toString()).toBe('סוד-סופר-חשוב');
    expect(openBytes(sealed, 'another-purpose')).toBeNull();
    expect(openBytes(`${sealed.slice(0, -2)}xy`, 'form-result')).toBeNull();
    expect(openBytes('garbage', 'form-result')).toBeNull();
  });

  it('produce a different ciphertext each time', () => {
    expect(sealBytes(Buffer.from('same'), 'p')).not.toBe(sealBytes(Buffer.from('same'), 'p'));
  });
});

describe('passwords', () => {
  it('verifies the right password and rejects the wrong one', () => {
    const hash = hashPassword('correct horse battery staple');
    expect(hash.startsWith('scrypt:')).toBe(true);
    expect(verifyPassword('correct horse battery staple', hash)).toBe(true);
    expect(verifyPassword('wrong', hash)).toBe(false);
    expect(verifyPassword('x', 'not-a-hash')).toBe(false);
  });

  it('salts, so the same password hashes differently', () => {
    expect(hashPassword('same')).not.toBe(hashPassword('same'));
  });
});

describe('comparison and identifiers', () => {
  it('compares safely regardless of length', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'much-longer')).toBe(false);
  });

  it('never stores a raw IP address', () => {
    const hash = hashIp('203.0.113.42');
    expect(hash).not.toContain('203.0.113');
    expect(hash).toHaveLength(32);
    // The same /24 hashes alike, which is what rate limiting needs.
    expect(hashIp('203.0.113.99')).toBe(hash);
    expect(hashIp(null)).toBeNull();
  });

  it('fingerprints without revealing', () => {
    expect(fingerprint('super-secret')).toHaveLength(8);
    expect(fingerprint('super-secret')).not.toContain('secret');
  });
});

describe('upload guard', () => {
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0, 0, 0, 13]), Buffer.from('IHDR'),
    Buffer.from([0, 0, 1, 0x2c, 0, 0, 0, 0xc8]), Buffer.alloc(20),
  ]);

  it('identifies a real PNG and reads its dimensions', () => {
    expect(sniffMime(png)).toBe('image/png');
    expect(imageDimensions(png, 'image/png')).toEqual({ width: 300, height: 200 });
  });

  it('rejects an executable renamed as an image', () => {
    const exe = Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(60)]);
    expect(checkUpload(exe, 'image/png').ok).toBe(false);
  });

  it('rejects a content type that disagrees with the bytes', () => {
    expect(checkUpload(png, 'image/gif').ok).toBe(false);
    expect(checkUpload(png, 'image/png').ok).toBe(true);
  });

  it('rejects an empty or oversized file', () => {
    expect(checkUpload(Buffer.alloc(0), 'image/png').ok).toBe(false);
    expect(checkUpload(Buffer.alloc(20 * 1024 * 1024), 'image/png').ok).toBe(false);
  });

  it('rejects an SVG that can execute', () => {
    const active = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(svgIsSafe(active)).toBe(false);
    expect(checkUpload(active, 'image/svg+xml').ok).toBe(false);
  });

  it('accepts a static SVG', () => {
    const safe = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>');
    expect(svgIsSafe(safe)).toBe(true);
    expect(checkUpload(safe, 'image/svg+xml').ok).toBe(true);
  });

  it('rejects an SVG with an inline event handler or external entity', () => {
    expect(svgIsSafe(Buffer.from('<svg onload="alert(1)"></svg>'))).toBe(false);
    expect(svgIsSafe(Buffer.from('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg/>'))).toBe(false);
  });
});

describe('audit redaction', () => {
  it('never records a secret value', () => {
    const redacted = redact({ name: 'ok', apiKey: 'sk_live_123', nested: { password: 'hunter2' } }) as Record<string, unknown>;
    expect(redacted.name).toBe('ok');
    expect(redacted.apiKey).toBe('[redacted]');
    expect((redacted.nested as Record<string, unknown>).password).toBe('[redacted]');
  });

  it('truncates very long values', () => {
    expect(String((redact({ note: 'x'.repeat(500) }) as Record<string, unknown>).note)).toHaveLength(241);
  });
});

/**
 * Next's image optimiser fetches whatever origin the config permits and
 * re-serves it from this site's own domain. A wildcard host makes every
 * deployment an open image proxy: anyone can point `/_next/image?url=…` at any
 * server and have the client's site pay for the traffic and vouch for the
 * content. The only remote origin a site legitimately loads images from is its
 * own public bucket.
 */
describe('image optimiser host allow-list', () => {
  it('allows nothing when no public bucket is configured', () => {
    expect(allowedImageHosts(undefined)).toEqual([]);
    expect(allowedImageHosts('')).toEqual([]);
    expect(allowedImageHosts('   ')).toEqual([]);
  });

  it('allows exactly the configured bucket, and only under its own path', () => {
    // The port is always named: Next reads an omitted one as "any port".
    expect(allowedImageHosts('https://cdn.example.com/media/')).toEqual([
      { protocol: 'https', hostname: 'cdn.example.com', port: '', pathname: '/media/**' },
    ]);
    expect(allowedImageHosts('https://files.example.com')).toEqual([
      { protocol: 'https', hostname: 'files.example.com', port: '', pathname: '/**' },
    ]);
    expect(allowedImageHosts('https://files.example.com:8443/x')).toEqual([
      { protocol: 'https', hostname: 'files.example.com', port: '8443', pathname: '/x/**' },
    ]);
  });

  it('refuses to widen the policy on a malformed value', () => {
    expect(allowedImageHosts('not a url')).toEqual([]);
  });

  it('is what next.config.mjs actually uses, with no wildcard host', () => {
    const source = readFileSync('next.config.mjs', 'utf8');
    expect(source).toContain('allowedImageHosts(process.env.S3_PUBLIC_BASE_URL)');
    expect(source).not.toMatch(/hostname:/);
  });
});
