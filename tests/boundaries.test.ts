import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ensureSchemas } from '@core/db/client';
import { safeInternalPath, isSafeInternalPath } from '@core/security/urls';
import { adminReturnPath, localRedirect } from '@core/security/redirect';
import { safeHref } from '@core/security/sanitize';
import { jsonLdHtml } from '@core/seo/jsonld';
import { isInlineSafe, mediaHeaders, safeDownloadName, isMediaPath, MEDIA_CSP } from '@core/media/serving';
import { SYSTEM_ACTOR, createEntry, deleteEntry, getEntry, upsertRedirect, listRedirects, publishEntry, updateEntry } from '@core/content/entries';
import { telHref, whatsappHref, toInternationalDigits } from '@core/util/phone';
import { envStatus } from '@core/util/health';

/**
 * THE INVARIANTS A CLIENT SITE MUST NOT BE ABLE TO BREAK.
 *
 * Everything here is a boundary the engine owns on behalf of every site built
 * from this repository: where a redirect may point, what may reach a script
 * element, what a browser is allowed to render from the media store. A client
 * build is expected to add pages, fields and sections — none of which should be
 * able to move one of these lines.
 */

beforeAll(async () => {
  await ensureSchemas();
});

// ── Navigation targets ──────────────────────────────────────────────────────

/**
 * These are not hypothetical. A browser resolves each of them against the host
 * rather than the path, so `startsWith('/')` accepts every one.
 */
const ESCAPES = [
  '//evil.test',
  '/\\evil.test',
  '/\\/evil.test',
  '\\/evil.test',
  '\\\\evil.test',
  'https://evil.test',
  'http://evil.test',
  '  //evil.test',
  `/${String.fromCharCode(9)}/evil.test`,
  `/${String.fromCharCode(10)}/evil.test`,
  'javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  // A path until its dot segments are resolved — then an authority. Next
  // resolves them when it writes a redirect, and answered `/promo` with
  // `308 Location: http://evil.test` for a rule stored with this target.
  '/.//evil.test',
  '/%2e//evil.test',
  '/a/..//evil.test',
  '/././/evil.test',
];

describe('internal navigation targets', () => {
  it.each(ESCAPES)('refuses %j as an internal path', (value) => {
    expect(safeInternalPath(value)).toBeNull();
    expect(isSafeInternalPath(value)).toBe(false);
  });

  it.each(['/', '/about', '/blog/post?a=1#b', '#contact', '/a b'])('accepts %j', (value) => {
    expect(safeInternalPath(value)).toBe(value);
  });

  /**
   * Cleaning a path would turn one address into a different one without saying
   * so. A value carrying a character the browser removes before parsing is
   * refused instead.
   */
  it('refuses a path with a control character rather than cleaning it', () => {
    expect(safeInternalPath(`/about${String.fromCharCode(9)}x`)).toBeNull();
    expect(safeInternalPath(`/about${String.fromCharCode(10)}x`)).toBeNull();
    expect(safeInternalPath(`/about${String.fromCharCode(13)}x`)).toBeNull();
    expect(safeInternalPath(`/about${String.fromCharCode(0)}`)).toBeNull();
  });

  it('trims the ends, because a pasted value often carries them', () => {
    expect(safeInternalPath('  /about  ')).toBe('/about');
  });

  /** Where a browser that is at `base` goes when it follows `location`. */
  function followed(location: string, base: string): URL {
    return new URL(location, base);
  }

  it('never sends a browser to another origin, whatever it is handed', () => {
    for (const value of [...ESCAPES, '/.//evil.test', '/admin/../..//evil.test', '/./\\evil.test']) {
      const location = localRedirect(value, { fallback: '/admin' }).headers.get('location')!;
      expect(location, JSON.stringify(value)).toMatch(/^\/(?!\/)/);
      for (const base of ['https://site.example/x', 'https://preview-abc.vercel.app/api/auth/password']) {
        expect(followed(location, base).origin).toBe(new URL(base).origin);
      }
    }
  });

  /**
   * A redirect that names a host can only name the wrong one somewhere. With
   * `SITE_URL` as the base, a Vercel preview — reached at its deployment URL
   * or its branch alias, never at `SITE_URL`, which is `http://localhost:3000`
   * when unset — answered a sign-in with a redirect to another origin, which
   * the CSP's `form-action 'self'` refuses: the form did nothing. `req.url` is
   * no better (`next start` builds it from the interface it bound to) and a
   * forwarded header is one the caller wrote. A path names none of them.
   */
  it('names no host at all, so the browser stays on the address it used', () => {
    for (const target of ['/admin', '/admin/login?error=bad_credentials', '/blog/post?a=1#b']) {
      expect(localRedirect(target).headers.get('location')).toBe(target);
    }
  });

  it('writes a path a header can carry', () => {
    const location = localRedirect('/שירותים/בדיקה?ש=1').headers.get('location')!;
    expect(location).toMatch(/^[\x21-\x7e]+$/);
    expect(decodeURIComponent(location)).toBe('/שירותים/בדיקה?ש=1');
  });

  it('falls back rather than throwing on an empty or absent target', () => {
    expect(localRedirect(null).headers.get('location')).toBe('/');
    expect(localRedirect('', { fallback: '/admin' }).headers.get('location')).toBe('/admin');
    expect(localRedirect('#top', { fallback: '/admin' }).headers.get('location')).toBe('/admin');
    expect(localRedirect('/x', { status: 303 }).status).toBe(303);
  });

  it('sends a signed-in person back inside the admin and nowhere else', () => {
    expect(adminReturnPath('/admin/inbox?status=new')).toBe('/admin/inbox?status=new');
    expect(adminReturnPath('/admin')).toBe('/admin');
    for (const value of ['/administrator', '/admin-tips', '/admin/../contact', '/', '//evil.test', null, '', '/admin/login', '/admin/login?redirectTo=%2Fadmin%2Flogin']) {
      expect(adminReturnPath(value), JSON.stringify(value)).toBe('/admin');
    }
  });
});

describe('link fields', () => {
  it.each(ESCAPES.filter((value) => !value.startsWith('http')))(
    'refuses %j as a link target',
    (value) => expect(safeHref(value)).toBeNull(),
  );

  it('refuses an absolute URL that smuggles credentials', () => {
    expect(safeHref('https://user:pass@evil.test')).toBeNull();
  });

  it('still allows the everyday cases', () => {
    expect(safeHref('/about')).toBe('/about');
    expect(safeHref('https://example.com/page')).toBe('https://example.com/page');
    expect(safeHref('mailto:a@b.com')).toBe('mailto:a@b.com');
  });
});

describe('stored redirects', () => {
  it('refuses to store a rule that would leave the site', async () => {
    for (const target of ESCAPES) {
      await expect(upsertRedirect('/old-page', target)).rejects.toThrow();
    }
    const rules = await listRedirects();
    expect(rules.some((rule) => rule.fromPath === '/old-page')).toBe(false);
  });

  it('stores an ordinary rule', async () => {
    await upsertRedirect('/old', '/new', 'test');
    const rules = await listRedirects();
    expect(rules.find((rule) => rule.fromPath === '/old')?.toPath).toBe('/new');
  });

  /**
   * Renaming a published page and renaming it back used to leave `/a → /b` and
   * `/b → /a`: a 308 loop, cached by browsers, with the live page unreachable
   * from either address. Nothing failed — the rules were each valid on their
   * own — and the owner had no way to see it from the admin.
   */
  it('cannot be made to point at itself in a loop', async () => {
    await upsertRedirect('/loop-a', '/loop-b');
    await upsertRedirect('/loop-b', '/loop-a');

    const rules = await listRedirects();
    const forward = rules.find((rule) => rule.fromPath === '/loop-a');
    const back = rules.find((rule) => rule.fromPath === '/loop-b');
    expect(back?.toPath).toBe('/loop-a');
    // The rule that would have completed the cycle is gone, not merely disabled.
    expect(forward).toBeUndefined();
  });

  it('collapses a chain into one hop', async () => {
    await upsertRedirect('/chain-1', '/chain-2');
    await upsertRedirect('/chain-2', '/chain-3');

    const rules = await listRedirects();
    expect(rules.find((rule) => rule.fromPath === '/chain-1')?.toPath).toBe('/chain-3');
    expect(rules.find((rule) => rule.fromPath === '/chain-2')?.toPath).toBe('/chain-3');
  });

  it('survives a published page being renamed and renamed back', async () => {
    const entry = await createEntry(
      'page',
      { slug: 'rename-there', title: 'דף', data: { body: 'טקסט' } },
      SYSTEM_ACTOR,
    );
    await publishEntry(entry.id, SYSTEM_ACTOR);
    await updateEntry(entry.id, { slug: 'rename-back', title: 'דף', data: { body: 'טקסט' } }, SYSTEM_ACTOR);
    await publishEntry(entry.id, SYSTEM_ACTOR);
    await updateEntry(entry.id, { slug: 'rename-there', title: 'דף', data: { body: 'טקסט' } }, SYSTEM_ACTOR);
    await publishEntry(entry.id, SYSTEM_ACTOR);

    const rules = await listRedirects();
    const relevant = rules.filter((rule) => rule.fromPath.includes('rename-'));
    // Whatever rules remain, following them must terminate.
    const targets = new Map(relevant.map((rule) => [rule.fromPath, rule.toPath]));
    let current = '/rename-there';
    for (let hop = 0; hop < 10 && targets.has(current); hop += 1) current = targets.get(current)!;
    expect(targets.has(current)).toBe(false);
    expect(current).toBe('/rename-there');
  });
});

/**
 * WhatsApp is the contact channel most Israeli visitors actually use, and the
 * one whose link format is least forgiving: `wa.me` needs full international
 * digits, while an owner types the number the way they say it. Five different
 * call sites used to normalise it five different ways, and four of them
 * produced a button that opened an empty conversation.
 */
describe('contact links', () => {
  it('turns a local number into a working WhatsApp address', () => {
    expect(whatsappHref('050-123-4567')).toBe('https://wa.me/972501234567');
    expect(whatsappHref('+972 50-123-4567')).toBe('https://wa.me/972501234567');
    expect(whatsappHref('00972501234567')).toBe('https://wa.me/972501234567');
    expect(whatsappHref('972501234567')).toBe('https://wa.me/972501234567');
  });

  it('honours the country the site is configured for', () => {
    expect(toInternationalDigits('020 7946 0000', 'GB')).toBe('442079460000');
    // An unknown country is left as written rather than guessed at.
    expect(toInternationalDigits('0123456789', 'ZZ')).toBe('0123456789');
  });

  it('carries a prepared message', () => {
    expect(whatsappHref('0501234567', 'שלום')).toBe(`https://wa.me/972501234567?text=${encodeURIComponent('שלום')}`);
  });

  it('offers no link at all rather than a broken one', () => {
    expect(whatsappHref('')).toBeNull();
    expect(whatsappHref(null)).toBeNull();
    expect(whatsappHref('12')).toBeNull();
    expect(telHref('')).toBeNull();
    expect(telHref('  ')).toBeNull();
  });

  it('keeps a tel: target dialable', () => {
    expect(telHref('050-123-4567')).toBe('tel:0501234567');
    expect(telHref('+972 50 123 4567')).toBe('tel:+972501234567');
  });
});

// ── Structured data ─────────────────────────────────────────────────────────

describe('JSON-LD serialisation', () => {
  it('cannot close the script element it is written into', () => {
    const html = jsonLdHtml({ name: '</script><script>alert(1)</script>', '@type': 'Thing' });
    expect(html).not.toContain('<');
    expect(html).not.toContain('>');
    expect(html.toLowerCase()).not.toContain('</script');
  });

  it('escapes the characters an HTML parser acts on, and nothing else', () => {
    const html = jsonLdHtml({ a: '<', b: '>', c: '&', d: 'שלום' });
    expect(html).toContain('\\u003c');
    expect(html).toContain('\\u003e');
    expect(html).toContain('\\u0026');
    expect(html).toContain('שלום');
  });

  it('round-trips to the same object a consumer would read', () => {
    const value = { name: 'a</script>b', nested: { url: 'https://x.test/?a=1&b=2' } };
    expect(JSON.parse(jsonLdHtml(value))).toEqual(value);
  });

  it('says nothing rather than emitting an empty tag', () => {
    expect(jsonLdHtml(null)).toBe('');
    expect(jsonLdHtml([])).toBe('');
  });
});

// ── Media delivery ──────────────────────────────────────────────────────────

describe('serving uploaded files', () => {
  it('never renders an SVG or a PDF as a document in this origin', () => {
    for (const type of ['image/svg+xml', 'application/pdf']) {
      expect(isInlineSafe(type)).toBe(false);
      const headers = mediaHeaders({ contentType: type, length: 10, visibility: 'public', key: '2025/abc.svg' });
      expect(headers['content-disposition']).toMatch(/^attachment;/);
    }
  });

  it('renders ordinary raster images inline', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']) {
      expect(isInlineSafe(type)).toBe(true);
      expect(mediaHeaders({ contentType: type, length: 10, visibility: 'public', key: 'a.png' })['content-disposition'])
        .toBe('inline');
    }
  });

  it('sandboxes every stored object, whatever its type', () => {
    const headers = mediaHeaders({ contentType: 'image/png', length: 1, visibility: 'public', key: 'a.png' });
    expect(headers['content-security-policy']).toContain('sandbox');
    expect(headers['content-security-policy']).toContain("default-src 'none'");
    expect(headers['x-content-type-options']).toBe('nosniff');
  });

  it('cannot be made to inject a second header through a filename', () => {
    const name = safeDownloadName('2025/a"b\r\nx-evil: 1.svg', 'image/svg+xml');
    expect(name).not.toContain('"');
    expect(name).not.toContain('\r');
    expect(name).not.toContain('\n');
  });

  /**
   * The proxy replaces the policy on every response it passes, so a header the
   * route sets is not the one the browser receives. The sandbox therefore has
   * to be applied there too, and this is the assertion that says so — the
   * header was silently overwritten until it was.
   */
  it('fetches redirect rules from the configured site, never from the Host header alone', () => {
    const proxy = readFileSync(path.join(process.cwd(), 'src', 'proxy.ts'), 'utf8');
    // SITE_URL, or the address the platform gave the deployment — both from
    // the environment, through the one rule `@core/env` uses too.
    expect(proxy).toContain('const configured = configuredSiteUrl(process.env);');
    expect(proxy).not.toMatch(/fetch\(new URL\('\/api\/redirects', req\.url\)/);
  });

  it('is sandboxed by the edge proxy, not only by the route', () => {
    const proxy = readFileSync(path.join(process.cwd(), 'src', 'proxy.ts'), 'utf8');
    expect(proxy).toContain('isMediaPath');
    expect(proxy).toContain('MEDIA_CSP');
    expect(isMediaPath('/api/media/file/public/2025/a.svg')).toBe(true);
    expect(isMediaPath('/blog/a-post')).toBe(false);
    expect(MEDIA_CSP).toContain('sandbox');
  });

  it('keeps a private object out of any cache', () => {
    expect(mediaHeaders({ contentType: 'image/png', length: 1, visibility: 'private', key: 'a.png' })['cache-control'])
      .toBe('private, no-store');
  });
});

// ── Environment reporting ───────────────────────────────────────────────────

describe('system report', () => {
  it('does not return the value of a variable that is not marked safe to echo', () => {
    const report = envStatus();
    const dbUrl = report.find((item) => item.name === 'ADMIN_DB_URL');
    expect(dbUrl?.status).toBe('ok');
    expect(dbUrl?.detail).not.toContain(process.env.ADMIN_DB_URL);
    expect(dbUrl?.fingerprint).toBeTruthy();

    const secrets = report.filter((item) => item.secret && item.status === 'ok');
    for (const item of secrets) {
      expect(item.detail).not.toContain(process.env[item.name]);
    }
  });

  it('still shows the handful of values an operator needs to read', () => {
    const appEnv = envStatus().find((item) => item.name === 'APP_ENV');
    expect(appEnv?.detail).toContain('development');
  });
});

// ── Content lifecycle ───────────────────────────────────────────────────────

describe('deleting an entry', () => {
  it('frees its address, so the same page can be written again', async () => {
    const created = await createEntry(
      'page',
      { slug: 'reused-address', title: 'ראשון', data: { body: 'טקסט' } },
      SYSTEM_ACTOR,
    );
    await deleteEntry(created.id, SYSTEM_ACTOR);
    expect(await getEntry(created.id)).toBeNull();

    // Before the fix this threw `slug_taken` against a row nobody could see.
    const again = await createEntry(
      'page',
      { slug: 'reused-address', title: 'שני', data: { body: 'טקסט' } },
      SYSTEM_ACTOR,
    );
    expect(again.slug).toBe('reused-address');
    expect(again.id).not.toBe(created.id);
  });
});

// ── The rule itself ─────────────────────────────────────────────────────────

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root)) {
    const full = path.join(root, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

/**
 * Redirects to somewhere this application does not control, each with a reason.
 * Every other redirect goes through `localRedirect`.
 */
const EXTERNAL_BY_DESIGN = new Set([
  // Google's own authorisation endpoint, built by `beginGoogleAuth` — and the
  // configured callback's host, where a sign-in started elsewhere is moved.
  'src/app/api/auth/google/start/route.ts',
  // A signed URL issued by the storage provider for a private object.
  'src/app/api/media/file/[...path]/route.ts',
]);

describe('every redirect target is decided in one place', () => {
  /**
   * This is the invariant behind `@core/security/redirect`. A page or route
   * added by a client build may redirect wherever it likes on this site — as
   * long as it asks `localRedirect`, which checks the target and writes it as
   * a path, so the browser stays on the address it used.
   *
   * `NextResponse.redirect(` is allowed only in the files above and in the
   * proxy, where Next itself turns a redirect to the request's own URL into a
   * path — so there it must be built from `req.url`, never a configured host.
   */
  it('accepts only localRedirect, the proxy built on req.url, or an allow-listed external', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(path.join(process.cwd(), 'src'))) {
      const relative = path.relative(process.cwd(), file);
      if (EXTERNAL_BY_DESIGN.has(relative)) continue;
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/NextResponse\.redirect\(\s*([\s\S]{0,60})/g)) {
        const argument = match[1]!.trimStart();
        const fromRequest = relative === 'src/proxy.ts'
          && (/^new URL\([^)]*req\.url\)/.test(argument) || /^login\b/.test(argument));
        if (!fromRequest) offenders.push(`${relative}: ${argument.split('\n')[0]!.slice(0, 50)}`);
      }
      if (relative !== 'src/core/security/redirect.ts' && /headers\.set\(\s*['"`]location['"`]|['"`]?location['"`]?\s*:\s*['"`/]/i.test(source)) {
        offenders.push(`${relative}: writes a Location header by hand`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('builds the proxy\'s sign-in redirect from the request too', () => {
    const proxy = readFileSync(path.join(process.cwd(), 'src/proxy.ts'), 'utf8');
    expect(proxy).toContain("new URL('/admin/login', req.url)");
  });

  it('has redirects to check, so the scan cannot pass by finding nothing', () => {
    const calls = sourceFiles(path.join(process.cwd(), 'src'))
      .map((file) => readFileSync(file, 'utf8'))
      .join('')
      .match(/localRedirect\(/g);
    expect(calls?.length ?? 0).toBeGreaterThan(12);
  });
});

// ── Styles under the CSP ────────────────────────────────────────────────────

/**
 * The CSP refuses every `style="…"` attribute and every `<style>` element
 * without the request nonce. Neither fails loudly: the server renders the
 * markup, the browser drops the style, hydration does not restore it, and the
 * page simply looks wrong — a sidebar without its border, a banner without its
 * width, a `fill` image at its intrinsic size. So the paths that render a style
 * are fixed here, and a build that adds another one fails.
 */
describe('every inline style reaches the page in a form the CSP accepts', () => {
  // Code only: the comments explaining this rule mention what it forbids.
  const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const tsxFiles = sourceFiles(path.join(process.cwd(), 'src'))
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => ({ relative: path.relative(process.cwd(), file), source: code(file) }));

  /** Files where a style prop never becomes an HTML attribute, each with a reason. */
  const STYLE_PROPS_BY_DESIGN = new Set([
    // The share image: Satori draws this JSX into a PNG. No browser parses it.
    'src/app/og/route.tsx',
  ]);

  it('has no style prop on any element a browser will render', () => {
    const offenders = tsxFiles
      .filter(({ relative, source }) => !STYLE_PROPS_BY_DESIGN.has(relative) && /\bstyle=\{/.test(source))
      .map(({ relative }) => `${relative}: use a class, or scopedStyle() + <ScopedStyles> (@core/security/style)`);
    expect(offenders).toEqual([]);
  });

  it('writes <style> elements only through NoncedStyle', () => {
    const offenders = tsxFiles
      .filter(({ relative, source }) => relative !== 'src/core/security/NoncedStyle.tsx' && /<style[\s>]/.test(source))
      .map(({ relative }) => `${relative}: render <NoncedStyle> or <ScopedStyles> instead`);
    expect(offenders).toEqual([]);
  });

  it('renders images through @core/media/Image, which positions them with classes', () => {
    const offenders = sourceFiles(path.join(process.cwd(), 'src'))
      .map((file) => path.relative(process.cwd(), file))
      .filter((relative) => relative !== 'src/core/media/Image.tsx')
      .filter((relative) => /from ['"]next\/image['"]/.test(code(relative)))
      .map((relative) => `${relative}: import { Image } from '@core/media/Image'`);
    expect(offenders).toEqual([]);
  });

  it('still finds the paths it guards, so the scan cannot pass by finding nothing', () => {
    expect(tsxFiles.length).toBeGreaterThan(50);
    expect(tsxFiles.some(({ source }) => source.includes('<NoncedStyle'))).toBe(true);
    // The sanctioned path for a dynamic style renders through NoncedStyle too.
    // No screen of the template needs it today; a site that does uses it.
    expect(tsxFiles.find(({ relative }) => relative === 'src/core/security/ScopedStyles.tsx')?.source).toContain('<NoncedStyle');
    expect(tsxFiles.some(({ source }) => /from '@core\/media\/Image'/.test(source))).toBe(true);
  });

  /**
   * The one policy that keeps 'unsafe-inline': uploaded files. A raster image
   * opened on its own is drawn by the browser's image viewer, which centres it
   * with inline styles that this response's policy governs. The response is the
   * image bytes and nothing else, under `default-src 'none'` and a sandbox.
   */
  it('confines the media exception to a sandboxed policy with nothing else allowed', () => {
    const directives = MEDIA_CSP.split(';').map((directive) => directive.trim());
    expect(directives).toContain("default-src 'none'");
    expect(directives).toContain('sandbox');
    // It may be tightened, never widened.
    for (const directive of directives) {
      expect(["default-src 'none'", "style-src 'unsafe-inline'", 'sandbox']).toContain(directive);
    }
  });
});
