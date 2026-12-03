/**
 * STYLES UNDER A STRICT CONTENT-SECURITY-POLICY.
 *
 * The policy allows a `<style>` element only when it carries the request
 * nonce, and allows no `style="…"` attribute at all (`docs/SECURITY.md`). A
 * React `style={…}` prop is rendered on the server as exactly such an
 * attribute, so the browser drops it — and hydration does not put it back. The
 * element simply renders without it.
 *
 * Almost every style is a class. For the few values that are only known at
 * request time — a bar's height, an accent colour from content, an animation
 * delay per item — this module turns the declarations into a rule on a
 * generated class, delivered by `<ScopedStyles>` in a nonced `<style>` element:
 *
 *   const bar = scopedStyle({ height: `${percent}%` });
 *   <ScopedStyles styles={[bar]} />
 *   <div className={`rounded bg-brand-500 ${bar.className}`} />
 *
 * A value that could end the declaration, the rule or the element is dropped
 * rather than repaired, so content can never become CSS structure.
 */

export type StyleValue = string | number | null | undefined | false;
export type StyleDeclarations = Record<string, StyleValue>;

export interface ScopedStyle {
  /** The class to put on the element. Empty when there was nothing to style. */
  className: string;
  /** The rule that styles it. Rendered by `<ScopedStyles>`. */
  css: string;
}

/**
 * Properties a bare number is written into without a unit — the same list
 * React applies to `style={…}`, so an object moved from a style prop means the
 * same thing here.
 */
const UNITLESS = new Set([
  'animation-iteration-count', 'aspect-ratio', 'border-image-outset', 'border-image-slice',
  'border-image-width', 'box-flex', 'box-flex-group', 'box-ordinal-group', 'column-count', 'columns',
  'flex', 'flex-grow', 'flex-positive', 'flex-shrink', 'flex-negative', 'flex-order', 'font-weight',
  'grid-area', 'grid-row', 'grid-row-end', 'grid-row-span', 'grid-row-start', 'grid-column',
  'grid-column-end', 'grid-column-span', 'grid-column-start', 'line-clamp', 'line-height', 'opacity',
  'order', 'orphans', 'scale', 'tab-size', 'widows', 'z-index', 'zoom', 'fill-opacity', 'flood-opacity',
  'stop-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'stroke-opacity',
  'stroke-width',
]);

/**
 * Characters that would let a value leave its declaration (`;`), its rule
 * (`{` `}`), the style element (`<`), or hide the rest of the sheet in a
 * comment or an escape sequence.
 */
const FORBIDDEN_IN_VALUE = /[<>{};\\]|\/\*|\*\/|[\u0000-\u001f\u007f]/;

function balanced(value: string): boolean {
  let quote: string | null = null;
  let depth = 0;
  for (const char of value) {
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return quote === null && depth === 0;
}

/** `backgroundColor` → `background-color`, `WebkitLineClamp` → `-webkit-line-clamp`. */
function propertyName(key: string): string | null {
  if (/^--[A-Za-z0-9_-]+$/.test(key)) return key;
  if (/^[a-z][a-z-]*$/.test(key)) return key;
  if (!/^[A-Za-z]+$/.test(key)) return null;
  const kebab = key.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);
  return /^(webkit|moz|ms)-/.test(kebab) ? `-${kebab}` : kebab;
}

function propertyValue(property: string, value: StyleValue): string | null {
  if (value === null || value === undefined || value === false) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    if (value === 0 || property.startsWith('--') || UNITLESS.has(property.replace(/^-(webkit|moz|ms)-/, ''))) {
      return String(value);
    }
    return `${value}px`;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || FORBIDDEN_IN_VALUE.test(trimmed) || !balanced(trimmed)) return null;
  return trimmed;
}

/**
 * Serialise declarations to `property:value;…`. Accepts the same object a
 * React `style` prop takes — camelCase or kebab-case names, custom properties,
 * numbers with React's px rule. Anything unsafe is left out.
 */
export function cssDeclarations(style: StyleDeclarations): string {
  const out: string[] = [];
  for (const [key, raw] of Object.entries(style)) {
    const property = propertyName(key);
    if (!property) continue;
    const value = propertyValue(property, raw);
    if (value === null) continue;
    out.push(`${property}:${value}`);
  }
  return out.join(';');
}

/** cyrb53: a fast, well-mixed 53-bit string hash — deterministic on server and client. */
function hash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * A class and the rule behind it. The class name is derived from the
 * declarations, so the same values always share one rule and one class.
 *
 * The rule has the specificity of a single class and is emitted after the
 * site's stylesheet, so it wins over a utility class on the same element —
 * the way an inline style used to.
 */
export function scopedStyle(style: StyleDeclarations): ScopedStyle {
  const body = cssDeclarations(style);
  if (!body) return { className: '', css: '' };
  const className = `ds-${hash(body)}`;
  return { className, css: `.${className}{${body}}` };
}

/** The rules for a set of scoped styles, each once, in first-seen order. */
export function scopedCss(styles: ReadonlyArray<ScopedStyle | null | undefined | false>): string {
  const seen = new Set<string>();
  for (const style of styles) {
    if (style && style.css) seen.add(style.css);
  }
  return [...seen].join('\n');
}

/**
 * Text that is safe to place inside a `<style>` element. An HTML parser ends
 * the element at the first `</style`, whatever the CSS around it means, so `<`
 * is written as the CSS escape `\3c ` — identical to CSS, inert to HTML. It has
 * no legitimate use in CSS outside a string, where the escape reads the same.
 */
export function styleElementText(css: string): string {
  return css.replace(/</g, '\\3c ');
}

/** The shape of a CSP nonce, as the proxy issues it and Next reads it. */
export function isCspNonce(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9+/_-]+={0,2}$/.test(value) && value.length <= 128;
}
