import sanitizeHtmlLib from 'sanitize-html';
import { Lexer, Marked, type TokenizerExtension, type RendererExtension, type Tokens } from 'marked';
import { safeInternalPath } from './urls';

/**
 * Output sanitization for admin-authored rich content. Everything that can
 * execute is removed: scripts, styles, event handlers, iframes, SVG, and unsafe
 * URL schemes. This runs on write *and* is safe to re-run on read.
 *
 * No `server-only` import: the same rules must be usable from scripts and
 * from tests.
 */
const ALLOWED_TAGS = [
  'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'br', 'hr', 'blockquote', 'pre', 'code',
  'ul', 'ol', 'li',
  'strong', 'em', 'b', 'i', 'u', 's', 'del', 'mark', 'small', 'sub', 'sup',
  'a', 'img', 'figure', 'figcaption',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
  'span', 'div',
];

/**
 * Ids in rich text live in their own namespace.
 *
 * An element's id is also a property of `window` — DOM clobbering. A paragraph
 * with `id="dataLayer"` replaces the array Google Tag Manager expects with an
 * HTML element, `id="fbq"` stops the Meta Pixel from loading, and an id named
 * after a variable the framework's own bootstrap reads can stop the page
 * hydrating at all. Rich text is written by editors and by AI connections, so
 * none of that may be one `id` away. Every id therefore gets `user-content-` in
 * front of it, where no global can live; a link in the same text that points
 * at one of its own ids is rewritten to match, so an in-article table of
 * contents keeps working, while a link to an id the text does not define — the
 * page's own `#contact` section, say — is left exactly as written.
 */
const ID_PREFIX = 'user-content-';
const SAFE_ID = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;

function namespacedId(value: string | undefined): string | null {
  if (!value) return null;
  const bare = value.startsWith(ID_PREFIX) ? value.slice(ID_PREFIX.length) : value;
  return SAFE_ID.test(bare) ? `${ID_PREFIX}${bare}` : null;
}

function withNamespacedId(tagName: string, attribs: Record<string, string>, defined: Set<string>) {
  if (!('id' in attribs)) return { tagName, attribs };
  const { id, ...rest } = attribs;
  const next = namespacedId(id);
  if (!next) return { tagName, attribs: rest };
  // Only an element that survives sanitising defines an anchor.
  if (ALLOWED_TAGS.includes(tagName)) defined.add(next);
  return { tagName, attribs: { ...rest, id: next } };
}

const FRAGMENT_LINK = /(<a\b[^>]*?\shref=")#([^"]*)"/g;

const options: sanitizeHtmlLib.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    // `rel` and `target` must be allowed here or the transform below, which
    // adds them, would have its work stripped straight back out.
    a: ['href', 'title', 'id', 'rel', 'target'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
    th: ['scope', 'colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
    // `dir` and `lang` are load-bearing for mixed Hebrew/English content.
    '*': ['id', 'dir', 'lang'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https', 'data'] },
  allowProtocolRelative: false,
  transformTags: {
    a: (tagName, attribs) => {
      // Judged as the browser reads it: a leading tab, newline or space is
      // dropped before the scheme, so `\thttps://…` is an external link too.
      const href = (attribs.href ?? '').replace(/^[\u0000-\u0020]+/, '');
      const external = /^https?:/i.test(href);
      // `rel` and `target` are the engine's, never the author's: a kept
      // `rel="opener"` with `target="_blank"` hands the new tab this one.
      const { rel: _rel, target: _target, ...rest } = attribs;
      return {
        tagName,
        attribs: {
          ...rest,
          ...(external ? { rel: 'nofollow noopener noreferrer', target: '_blank' } : {}),
        },
      };
    },
    img: (tagName, attribs) => ({ tagName, attribs: { ...attribs, loading: 'lazy', decoding: 'async' } }),
  },
  disallowedTagsMode: 'discard',
};

export function sanitizeHtml(dirty: string): string {
  const defined = new Set<string>();
  const clean = sanitizeHtmlLib(dirty ?? '', {
    ...options,
    transformTags: {
      ...options.transformTags,
      // Runs after the tag-specific transform, on every element.
      '*': (tagName, attribs) => withNamespacedId(tagName, attribs, defined),
    },
  });
  if (defined.size === 0) return clean;
  return clean.replace(FRAGMENT_LINK, (match, head: string, fragment: string) => {
    const target = namespacedId(fragment);
    return target && defined.has(target) ? `${head}#${target}"` : match;
  });
}

/**
 * Hebrew joins a one-letter word to the next with a hyphen or a maqaf:
 * "בקרו ב-www.example.co.il", "כתבו ל-info@example.co.il". GFM links a bare
 * `www.` address only after a space or a bracket, and takes the hyphen into
 * an e-mail address (`mailto:-info@…`). This rule takes a bare `www.` or
 * e-mail address right after a Hebrew letter and a hyphen, matched exactly
 * as GFM matches it, and leaves the prefix as text. Everything else is GFM's.
 */
const HEBREW_PREFIX = /^[\u05D0-\u05EA][-\u05BE]/;
const hebrewPrefixedAddress: TokenizerExtension & RendererExtension = {
  name: 'hebrewPrefixedAddress',
  level: 'inline',
  start: (src) => src.search(/[\u05D0-\u05EA][-\u05BE](?:www\.|[A-Za-z0-9._+-]+@)/),
  tokenizer(src) {
    const prefix = HEBREW_PREFIX.exec(src)?.[0];
    if (!prefix || this.lexer.state.inLink) return undefined;
    const { url, _backpedal } = Lexer.rules.inline.gfm;
    const match = url.exec(src.slice(prefix.length));
    if (!match) return undefined;
    let address = match[0];
    let href: string;
    if (match[2] === '@') {
      href = `mailto:${address}`;
    } else if (match[1] === 'www.') {
      for (let previous = ''; previous !== address;) {
        previous = address;
        address = _backpedal.exec(address)?.[0] ?? '';
      }
      if (!address.startsWith('www.')) return undefined;
      href = `http://${address}`;
    } else {
      return undefined;
    }
    const link: Tokens.Link = {
      type: 'link', raw: address, href, text: address, autolink: true,
      tokens: [{ type: 'text', raw: address, text: address }],
    };
    return { type: 'hebrewPrefixedAddress', raw: prefix + address, tokens: [{ type: 'text', raw: prefix, text: prefix }, link] };
  },
  renderer(token) {
    return this.parser.parseInline(token.tokens ?? []);
  },
};

const markdown = new Marked({ async: false, gfm: true, breaks: false, extensions: [hebrewPrefixedAddress] });

/** Markdown → sanitized HTML. The only supported path for rich text. */
export function renderMarkdown(text: string): string {
  return sanitizeHtml(markdown.parse(text ?? '', { async: false }));
}

/** Strip every tag — for meta descriptions, excerpts and previews. */
export function toPlainText(value: string, maxLength = 0): string {
  const text = sanitizeHtmlLib(value ?? '', { allowedTags: [], allowedAttributes: {} })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (maxLength > 0 && text.length > maxLength) return `${text.slice(0, maxLength - 1).trimEnd()}…`;
  return text;
}

/** Escape for safe interpolation into an HTML attribute or text node. */
export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Only allow links that stay on this site or use a known-safe scheme.
 *
 * Blocks `javascript:`, `data:`, and every form a browser resolves against the
 * host rather than the path (`//evil.com`, `/\evil.com`). An internal target is
 * decided by `safeInternalPath`, so a link field and a redirect field cannot
 * disagree about what "stays on this site" means.
 */
export function safeHref(href: string | null | undefined): string | null {
  const value = (href ?? '').trim();
  if (!value) return null;
  if (/^https?:/i.test(value)) {
    // An absolute web URL must parse and must not smuggle credentials, which
    // are the usual way a link is made to look like one host and reach another.
    try {
      const url = new URL(value);
      return url.username || url.password ? null : value;
    } catch {
      return null;
    }
  }
  // `mailto:` and `tel:` carry no authority, so there is nothing to redirect.
  if (/^(mailto:|tel:)/i.test(value)) return value;
  return safeInternalPath(value);
}
