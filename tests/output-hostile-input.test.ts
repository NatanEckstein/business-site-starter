import { beforeAll, describe, expect, it } from 'vitest';
import { renderMarkdown, sanitizeHtml } from '@core/security/sanitize';
import { cssDeclarations, scopedStyle, styleElementText } from '@core/security/style';
import { jsonLdHtml } from '@core/seo/jsonld';
import { shareImageTitle } from '@core/seo/share-image';
import { createEntry, publishEntry, SYSTEM_ACTOR } from '@core/content/entries';
import { ensureSchemas } from '@core/db/client';
import type { SiteSettings } from '@site/settings';

/**
 * Output sanitisation under hostile input — rich text, scoped styles, JSON-LD
 * and the share-image title. Every assertion is the secure behaviour.
 */

beforeAll(async () => {
  await ensureSchemas();
});

/**
 * Every start tag in sanitize-html's output, with its attributes. The output
 * always double-quotes values and escapes `"` inside them, so a value is
 * `"[^"]*"` and text that merely looks like `onclick=` inside a value is not
 * mistaken for an attribute.
 */
function tags(html: string): Array<{ name: string; attributes: Record<string, string> }> {
  const out: Array<{ name: string; attributes: Record<string, string> }> = [];
  for (const [, name, rest] of html.matchAll(/<([A-Za-z][A-Za-z0-9]*)((?:\s+[^\s"'>\/=]+(?:="[^"]*")?)*)\s*\/?>/g)) {
    const attributes: Record<string, string> = {};
    for (const [, attribute, value] of rest!.matchAll(/\s+([^\s"'>\/=]+)(?:="([^"]*)")?/g)) {
      attributes[attribute!.toLowerCase()] = value ?? '';
    }
    out.push({ name: name!.toLowerCase(), attributes });
  }
  return out;
}

function anchors(html: string): Array<Record<string, string>> {
  return tags(html).filter((tag) => tag.name === 'a').map((tag) => tag.attributes);
}

/** What a browser navigates to: the URL parser strips leading/trailing C0 controls and spaces, and every tab/newline. */
function browserHref(href: string): string {
  return href.replace(/^[\u0000- ]+|[\u0000- ]+$/g, '').replace(/[\t\n\r]/g, '');
}

describe('rich text cannot carry script', () => {
  const payloads = [
    '[a](javascript:alert(1))',
    '[a](JaVaScRiPt:alert(1))',
    '[a](jav&#x09;ascript:alert(1))',
    '[a](&#106;avascript:alert(1))',
    '<a href="java&#10;script:alert(1)">x</a>',
    '<a href="data:text/html,<script>alert(1)</script>">x</a>',
    '[r]\n\n[r]: javascript:alert(1)',
    '<img src=x onerror=alert(1)>',
    '<img src="javascript:alert(1)">',
    '<noscript><a title="</noscript><img src=x onerror=alert(1)>">x</a></noscript>',
    '<svg><style><img src=x onerror=alert(1)></style></svg>',
    '<math><mi><mglyph><style><img src=x onerror=alert(1)>',
    '<xmp><img src=x onerror=alert(1)></xmp>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<form><button formaction=javascript:alert(1)>b</button></form>',
    '[t](https://e "\\"><img src=x onerror=alert(1)>")',
    '<a href=\'#x" onclick="alert(1)\'>x</a><p id="x">t</p>',
    '<div style="position:fixed;inset:0" class="fixed inset-0">overlay</div>',
  ];

  for (const payload of payloads) {
    it(JSON.stringify(payload), () => {
      const html = renderMarkdown(payload);
      for (const tag of tags(html)) {
        expect(tag.name, html).not.toMatch(/^(script|iframe|svg|math|style|form|button|noscript|xmp|object|embed|base|meta|link)$/);
        for (const attribute of Object.keys(tag.attributes)) {
          expect(attribute, html).not.toMatch(/^(on.*|style|class|srcdoc|formaction|srcset|xlink:href)$/);
        }
      }
      for (const anchor of anchors(html)) {
        if (anchor.href) expect(browserHref(anchor.href)).not.toMatch(/^(javascript|data|vbscript):/i);
      }
    });
  }

  it('namespaces ids so content cannot clobber globals', () => {
    expect(sanitizeHtml('<p id="__next_f">x</p>')).toContain('id="user-content-__next_f"');
  });
});

/**
 * An external link always opens without a handle on this page.
 *
 * `sanitize.ts` decides "external" with /^https?:/ on the raw attribute and
 * only then forces `rel="nofollow noopener noreferrer"`. The author's own
 * `rel` and `target` are allowed attributes. A leading tab, newline or space —
 * which the browser strips before navigating — makes the link "not external"
 * to the sanitiser, so `target="_blank" rel="opener"` survives: the opened
 * site gets `window.opener` and can redirect the visitor's tab of this site
 * to a look-alike page (reverse tabnabbing), and the link loses `nofollow`.
 */
describe('external links in rich text never keep an opener', () => {
  const variants = [
    '<a href="&#9;https://evil.example/" target="_blank" rel="opener">x</a>',
    '<a href="&#10;https://evil.example/" target="_blank" rel="opener">x</a>',
    '<a href=" https://evil.example/" target="_blank" rel="opener">x</a>',
    '<a href="https://evil.example/" target="_blank" rel="opener">x</a>',
  ];

  for (const payload of variants) {
    it(JSON.stringify(payload), () => {
      const html = renderMarkdown(payload);
      const [anchor] = anchors(html);
      expect(anchor).toBeDefined();
      if (!anchor!.href || !/^https?:/i.test(browserHref(anchor!.href))) return;
      const rel = (anchor!.rel ?? '').split(/\s+/);
      expect(rel, html).not.toContain('opener');
      if (anchor!.target) expect(rel, html).toContain('noopener');
      expect(rel, html).toContain('nofollow');
    });
  }
});

describe('scoped styles cannot leave their declaration', () => {
  const hostile = [
    'red;position:fixed',
    'red}body{display:none',
    'red</style><script>alert(1)</script>',
    'red/* x',
    'red */ }',
    '\\3c /style\\3e',
    'red\nposition:fixed',
    'url("a;b")',
    'url(a\'b)',
    'var(--x',
    'a) , b {',
    'expression(alert(1)',
  ];

  for (const value of hostile) {
    it(JSON.stringify(value), () => {
      const { css } = scopedStyle({ color: value, '--accent': value });
      expect(css).toBe('');
    });
  }

  it('property names come from keys and cannot carry CSS', () => {
    expect(cssDeclarations({ 'color:red;x': 'blue', 'a{': 'b', '--ok': '1px' } as never)).toBe('--ok:1px');
  });

  it('a style element body never contains a literal <', () => {
    expect(styleElementText('a{content:"</style><script>"}')).not.toContain('<');
  });
});

describe('JSON-LD cannot end its script element', () => {
  const values = ['</script><script>alert(1)</script>', '</SCRIPT >', '<!--<script>', '-->', '\u2028\u2029', '&lt;/script&gt;', ']]>'];

  it('escapes every sequence an HTML parser acts on, and stays the same JSON', () => {
    for (const value of values) {
      const data = { '@context': 'https://schema.org', name: value, nested: [{ text: value }] };
      const html = jsonLdHtml(data);
      expect(html).not.toMatch(/[<>&\u2028\u2029]/);
      expect(JSON.parse(html)).toEqual(data);
    }
  });
});

describe('the share image draws only published titles', () => {
  const settings = { seo: { defaultTitle: 'ברירת מחדל' }, business: { name: 'העסק' } } as unknown as SiteSettings;

  it('never draws a draft, a query value or an address', async () => {
    const slug = `qa-draft-${Date.now()}`;
    const draft = await createEntry('page', { slug, title: 'QA סוד שעוד לא פורסם', data: { body: 'x' } }, SYSTEM_ACTOR);
    expect(await shareImageTitle(`/${slug}`, settings)).toBe('ברירת מחדל');

    for (const raw of [
      `/${slug}?title=Your account is blocked`,
      'https://evil.example/',
      '//evil.example/x',
      '/\\evil.example',
      'javascript:alert(1)',
      `/${'a'.repeat(100_000)}`,
      '/../../etc/passwd',
    ]) {
      expect(await shareImageTitle(raw, settings), raw).toBe('ברירת מחדל');
    }

    // The same path draws the title once the page is published: the lookup works.
    await publishEntry(draft.id, SYSTEM_ACTOR);
    expect(await shareImageTitle(`/${slug}`, settings)).toBe('QA סוד שעוד לא פורסם');
  });
});
