/**
 * IS THIS SVG A PICTURE AND NOTHING ELSE?
 *
 * An SVG is an XML document a browser executes, so it is judged the way the
 * browser will read it, not by searching its text. Searching the text was not
 * enough: `<s:script xmlns:s="http://www.w3.org/2000/svg">` is a script to a
 * browser and no `<script` to a regular expression, and `&#106;avascript:` is
 * `javascript:` once the XML parser has decoded it.
 *
 * So the file is read by a strict XML tokenizer – stricter than a browser:
 * anything it is not certain how a browser reads (a DOCTYPE, a processing
 * instruction, an entity other than XML's five, a name outside ASCII, an
 * encoding other than UTF-8, malformed markup) is refused, never guessed at.
 * What it accepts is well-formed XML, which every browser parses the same way,
 * so the tree checked here is the tree that is rendered. Then every element
 * and attribute is resolved to its namespace and held to an allowlist:
 *
 *   elements    the SVG elements that draw (shapes, text, gradients, filters,
 *               animation), plus elements in the inert metadata namespaces
 *               editors write (RDF, Dublin Core, Inkscape, Illustrator…).
 *               Never script, foreignObject, or anything in the XHTML, MathML,
 *               XSLT or XInclude namespaces.
 *   attributes  plain SVG attributes, `xlink:` and `xml:` ones that only
 *               describe, and editors' metadata attributes. Never an event
 *               handler (`on…`), never `xml:base`.
 *   addresses   only to this document (`#id`, `url(#id)`): nothing is fetched
 *               from another server, no `javascript:` or `data:` – except a
 *               raster image embedded in `<image>` as `data:image/png` and the
 *               like, which is still a picture.
 *   styles      `<style>` and `style=""` without `@import`, without a `url()`
 *               to anything but `#id`, without CSS escapes that could spell
 *               either.
 *
 * Pure functions, no server import: the rule is the same wherever it runs.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

/**
 * Namespaces editors put metadata in. A browser gives their elements and
 * attributes no behaviour at all: no rendering, no script, no event handler.
 */
const INERT_NAMESPACES = new Set([
  'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  'http://purl.org/dc/elements/1.1/',
  'http://purl.org/dc/terms/',
  'http://creativecommons.org/ns#',
  'http://web.resource.org/cc/',
  'http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd',
  'http://inkscape.sourceforge.net/DTD/sodipodi-0.dtd',
  'http://www.inkscape.org/namespaces/inkscape',
  'http://www.bohemiancoding.com/sketch/ns',
  'http://www.serif.com/',
  'http://www.figma.com/figma/ns',
]);

/** Adobe Illustrator writes its metadata under several namespaces on this host. */
function isInertNamespace(uri: string): boolean {
  return INERT_NAMESPACES.has(uri) || /^http:\/\/ns\.adobe\.com\/[A-Za-z0-9_./-]+$/.test(uri);
}

/** The SVG elements a picture is made of. Case-sensitive, as SVG is. */
const SVG_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc', 'metadata', 'switch', 'a', 'view',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textPath', 'image', 'style',
  'clipPath', 'mask', 'pattern', 'marker', 'linearGradient', 'radialGradient', 'stop',
  'meshgradient', 'meshrow', 'meshpatch', 'hatch', 'hatchpath', 'solidcolor',
  'filter', 'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feConvolveMatrix',
  'feDiffuseLighting', 'feDisplacementMap', 'feDistantLight', 'feDropShadow', 'feFlood',
  'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur', 'feImage', 'feMerge', 'feMergeNode',
  'feMorphology', 'feOffset', 'fePointLight', 'feSpecularLighting', 'feSpotLight', 'feTile', 'feTurbulence',
  'animate', 'animateMotion', 'animateTransform', 'mpath', 'set',
]);

/** Elements whose `href` may embed a raster picture as a `data:` address. */
const EMBEDS_IMAGE = new Set(['image', 'feImage']);

/** Animation elements: what they animate is checked, so `href` cannot be animated into a script. */
const ANIMATES = new Set(['animate', 'animateMotion', 'animateTransform', 'set']);

const XLINK_ATTRIBUTES = new Set(['href', 'title', 'show', 'actuate', 'type', 'role', 'arcrole']);
const XML_ATTRIBUTES = new Set(['space', 'lang']);

/** A raster picture inside the file. Never SVG: a picture in a picture is checked by nobody. */
const RASTER_DATA_URI = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=\s]*$/i;

const NAME = /^[A-Za-z_][A-Za-z0-9._-]*(?::[A-Za-z_][A-Za-z0-9._-]*)?$/;
const MAX_DEPTH = 256;

class Refused extends Error {}

interface Attribute { name: string; value: string }

interface ElementScope {
  /** Prefix → namespace, as declared on this element and its ancestors. */
  namespaces: Map<string, string>;
  /** Default namespace in force (`xmlns="…"`), '' for none. */
  defaultNamespace: string;
  localName: string;
  namespace: string;
  qualifiedName: string;
  /** Text collected for a `<style>` element. */
  css: string[] | null;
}

/** Decode XML's five entities and character references. Anything else is refused. */
function decodeXmlText(raw: string): string {
  if (raw.includes('<')) throw new Refused('< in text');
  return raw.replace(/&([^;]{0,12});?/g, (whole, body: string) => {
    if (!whole.endsWith(';')) throw new Refused('bare &');
    switch (body) {
      case 'lt': return '<';
      case 'gt': return '>';
      case 'amp': return '&';
      case 'quot': return '"';
      case 'apos': return "'";
    }
    const numeric = /^#(?:x([0-9A-Fa-f]{1,6})|([0-9]{1,7}))$/.exec(body);
    if (!numeric) throw new Refused(`entity ${body}`);
    const code = numeric[1] !== undefined ? Number.parseInt(numeric[1], 16) : Number.parseInt(numeric[2]!, 10);
    if (!isXmlChar(code)) throw new Refused('invalid character reference');
    return String.fromCodePoint(code);
  });
}

function isXmlChar(code: number): boolean {
  return code === 0x9 || code === 0xa || code === 0xd
    || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);
}

/** Without whitespace and control characters, lower-cased: how a browser reads a scheme. */
function squeeze(value: string): string {
  return value.replace(/[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028\u2029\ufeff]+/g, '').toLowerCase();
}

/** An address that stays inside this document. */
function isLocalReference(value: string): boolean {
  return /^#[^\s#]*$/.test(value.trim());
}

/**
 * CSS – a `<style>` element or a `style` attribute. Refused when it could load
 * anything or when it hides what it says behind escapes.
 */
function checkCss(css: string): void {
  if (css.includes('\\')) throw new Refused('css escape');
  const text = css.toLowerCase();
  if (/@import|@namespace|expression\s*\(|-moz-binding|behavior\s*:|javascript:|vbscript:|data:/.test(squeeze(css))) throw new Refused('css directive');
  if (/(?:^|[^a-z-])(?:-webkit-)?(?:image-set|image|cross-fade|element|src)\s*\(/.test(text)) throw new Refused('css resource function');
  // CSS has no `url (`: a space there is something else pretending.
  if (/url\s+\(/.test(text)) throw new Refused('css url unreadable');
  const urls = cssUrls(text);
  // A `url(` that cannot be read to its closing bracket is not trusted either.
  if (!urls) throw new Refused('css url unreadable');
  for (const url of urls) {
    if (!isLocalReference(url)) throw new Refused('css url');
  }
}

const CSS_SPACE = /[\t\n\f\r ]/;

/**
 * The address inside every `url(…)`, read left to right in one pass, or null
 * when one is not closed. A single regular expression did this before, and
 * its optional spaces on three sides of an unquoted value let an unterminated
 * `url(` followed by spaces take seconds per kilobyte: a 4 KB file held the
 * upload request — and on one Node process, the whole site — for 19 seconds.
 */
function cssUrls(text: string): string[] | null {
  const found: string[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf('url(', from);
    if (at === -1) return found;
    let i = at + 4;
    while (i < text.length && CSS_SPACE.test(text[i]!)) i += 1;
    let value: string;
    const quote = text[i];
    if (quote === '"' || quote === "'") {
      const end = text.indexOf(quote, i + 1);
      if (end === -1) return null;
      value = text.slice(i + 1, end);
      i = end + 1;
    } else {
      const start = i;
      while (i < text.length && !CSS_SPACE.test(text[i]!) && !`'"()`.includes(text[i]!)) i += 1;
      value = text.slice(start, i);
    }
    while (i < text.length && CSS_SPACE.test(text[i]!)) i += 1;
    if (text[i] !== ')') return null;
    found.push(value);
    from = i + 1;
  }
}

/** Every attribute value, whatever the attribute: no scheme, no `url()` that leaves the file. */
function checkValue(value: string): void {
  const squeezed = squeeze(value);
  if (/javascript:|vbscript:|livescript:/.test(squeezed)) throw new Refused('script address');
  if (squeezed.includes('url(')) checkCss(value);
}

function resolveElement(qualifiedName: string, scope: ElementScope | null, attributes: Attribute[]): ElementScope {
  // A copy only where the element declares a namespace of its own: copying
  // the parent's map for every element made a file with many declarations
  // and many elements cost their product.
  const declares = attributes.some(({ name }) => name === 'xmlns' || name.startsWith('xmlns:'));
  const namespaces = declares ? new Map(scope?.namespaces ?? []) : scope?.namespaces ?? new Map<string, string>();
  let defaultNamespace = scope?.defaultNamespace ?? '';
  for (const { name, value } of attributes) {
    if (name === 'xmlns') {
      // Unprefixed elements are SVG – or nothing, which a browser would not draw.
      if (value !== SVG_NS) throw new Refused(`default namespace ${value}`);
      defaultNamespace = value;
    } else if (name.startsWith('xmlns:')) {
      const prefix = name.slice(6);
      if (prefix === 'xml' || prefix === 'xmlns' || !value) throw new Refused('reserved prefix');
      if (value !== SVG_NS && value !== XLINK_NS && !isInertNamespace(value)) throw new Refused(`namespace ${value}`);
      namespaces.set(prefix, value);
    }
  }
  const colon = qualifiedName.indexOf(':');
  const prefix = colon === -1 ? '' : qualifiedName.slice(0, colon);
  const localName = colon === -1 ? qualifiedName : qualifiedName.slice(colon + 1);
  const namespace = prefix ? namespaces.get(prefix) : defaultNamespace || SVG_NS;
  if (namespace === undefined) throw new Refused(`undeclared prefix ${prefix}`);
  return { namespaces, defaultNamespace, localName, namespace, qualifiedName, css: null };
}

/** The element and its attributes against the allowlist. */
function checkElement(element: ElementScope, attributes: Attribute[], depth: number): void {
  if (depth > MAX_DEPTH) throw new Refused('too deep');
  const isSvg = element.namespace === SVG_NS;
  if (!isSvg && !isInertNamespace(element.namespace)) throw new Refused(`element namespace ${element.namespace}`);
  if (isSvg && !SVG_ELEMENTS.has(element.localName)) throw new Refused(`element ${element.localName}`);
  if (depth === 0 && !(isSvg && element.localName === 'svg')) throw new Refused('root is not svg');

  const seen = new Set<string>();
  for (const { name, value } of attributes) {
    if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
    const colon = name.indexOf(':');
    const prefix = colon === -1 ? '' : name.slice(0, colon);
    const local = colon === -1 ? name : name.slice(colon + 1);
    const namespace = prefix === 'xml' ? XML_NS : prefix ? element.namespaces.get(prefix) : '';
    if (namespace === undefined) throw new Refused(`undeclared attribute prefix ${prefix}`);
    // Two spellings of one attribute: a browser keeps one of them, and not necessarily the one checked.
    const expanded = `${namespace}|${local}`;
    if (seen.has(expanded)) throw new Refused('duplicate attribute');
    seen.add(expanded);

    if (/^on/i.test(local)) throw new Refused('event handler');
    if (namespace === XML_NS) {
      if (!XML_ATTRIBUTES.has(local)) throw new Refused(`xml:${local}`);
    } else if (namespace === XLINK_NS) {
      if (!XLINK_ATTRIBUTES.has(local)) throw new Refused(`xlink:${local}`);
    } else if (namespace === SVG_NS || namespace === XMLNS_NS) {
      // An SVG attribute is never in the SVG namespace; a prefix that makes it so is a disguise.
      throw new Refused('attribute in element namespace');
    } else if (namespace && !isInertNamespace(namespace)) {
      throw new Refused(`attribute namespace ${namespace}`);
    } else if (!namespace && !/^[A-Za-z][A-Za-z0-9._-]*$/.test(local)) {
      throw new Refused('attribute name');
    }
    if (namespace && isInertNamespace(namespace)) continue;

    if (local === 'href' && (namespace === '' || namespace === XLINK_NS)) {
      const target = value.trim();
      const embedded = isSvg && EMBEDS_IMAGE.has(element.localName) && RASTER_DATA_URI.test(target);
      if (!embedded && !isLocalReference(target)) throw new Refused('external reference');
      continue;
    }
    if (!namespace && local === 'style') checkCss(value);
    if (isSvg && ANIMATES.has(element.localName) && !namespace && local === 'attributeName' && /href$|^on|^style$/i.test(value.trim())) {
      throw new Refused('animates a reference');
    }
    if (!namespace && /^(?:src|action|formaction|xlink|base)$/i.test(local)) throw new Refused(`attribute ${local}`);
    checkValue(value);
  }
}

/** Attributes of a start tag, strictly: quoted values, separated by whitespace, no `<` inside. */
function readAttributes(source: string): Attribute[] {
  const attributes: Attribute[] = [];
  let rest = source;
  while (rest.length) {
    if (!/^[ \t\r\n]/.test(rest)) throw new Refused('attributes not separated');
    rest = rest.replace(/^[ \t\r\n]+/, '');
    if (!rest.length) break;
    const match = /^([^\s=/>"'<]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/.exec(rest);
    if (!match) throw new Refused('attribute syntax');
    const name = match[1]!;
    if (!NAME.test(name)) throw new Refused('attribute name');
    attributes.push({ name, value: decodeXmlText(match[2] ?? match[3] ?? '') });
    rest = rest.slice(match[0].length);
  }
  return attributes;
}

/** Where a tag ends: the first `>` outside a quoted attribute value. */
function tagEnd(text: string, start: number): number {
  let quote = '';
  for (let i = start + 1; i < text.length; i += 1) {
    const char = text[i]!;
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return i;
    } else if (char === '<') {
      throw new Refused('< inside a tag');
    }
  }
  throw new Refused('unterminated tag');
}

/** The text of the document: UTF-8 only, without a byte that is not a character. */
function documentText(buffer: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(buffer);
  } catch {
    throw new Refused('not utf-8');
  }
  for (const char of text) {
    if (!isXmlChar(char.codePointAt(0)!)) throw new Refused('control character');
  }
  return text;
}

/**
 * Walk the document once. Throws `Refused` at the first thing that is not
 * plainly a picture.
 */
function walk(text: string): void {
  let pos = 0;
  const stack: ElementScope[] = [];
  let rootSeen = false;

  const declaration = /^<\?xml([ \t\r\n][^?]*)?\?>/.exec(text);
  if (declaration) {
    const encoding = /encoding[ \t\r\n]*=[ \t\r\n]*["']([^"']*)["']/.exec(declaration[1] ?? '');
    if (encoding && !/^utf-?8$/i.test(encoding[1]!)) throw new Refused('encoding');
    pos = declaration[0].length;
  }

  while (pos < text.length) {
    const lt = text.indexOf('<', pos);
    const chunk = text.slice(pos, lt === -1 ? text.length : lt);
    if (chunk) {
      if (chunk.includes(']]>')) throw new Refused(']]> in text');
      const decoded = decodeXmlText(chunk);
      if (!stack.length) {
        if (decoded.trim()) throw new Refused('text outside the root');
      } else {
        stack[stack.length - 1]!.css?.push(decoded);
      }
    }
    if (lt === -1) break;
    pos = lt;

    if (text.startsWith('<!--', pos)) {
      const end = text.indexOf('-->', pos + 4);
      if (end === -1) throw new Refused('unterminated comment');
      if (text.slice(pos + 4, end).includes('--')) throw new Refused('-- in comment');
      pos = end + 3;
      continue;
    }
    if (text.startsWith('<![CDATA[', pos)) {
      if (!stack.length) throw new Refused('cdata outside the root');
      const end = text.indexOf(']]>', pos + 9);
      if (end === -1) throw new Refused('unterminated cdata');
      stack[stack.length - 1]!.css?.push(text.slice(pos + 9, end));
      pos = end + 3;
      continue;
    }
    // DOCTYPE (and with it ENTITY and ATTLIST declarations), processing
    // instructions such as xml-stylesheet: nothing a picture needs.
    if (text.startsWith('<!', pos)) throw new Refused('declaration');
    if (text.startsWith('<?', pos)) throw new Refused('processing instruction');

    const close = tagEnd(text, pos);
    const tag = text.slice(pos + 1, close);
    pos = close + 1;

    if (tag.startsWith('/')) {
      const name = tag.slice(1).replace(/[ \t\r\n]+$/, '');
      const open = stack.pop();
      if (!open || open.qualifiedName !== name) throw new Refused('mismatched end tag');
      if (open.css) checkCss(open.css.join(''));
      continue;
    }

    // A style sheet is text; markup inside it would hide text from the check.
    if (stack[stack.length - 1]?.css) throw new Refused('element inside style');
    const selfClosing = tag.endsWith('/');
    const body = selfClosing ? tag.slice(0, -1) : tag;
    const nameMatch = /^[^\s/>]+/.exec(body);
    if (!nameMatch || !NAME.test(nameMatch[0])) throw new Refused('element name');
    if (!stack.length && rootSeen) throw new Refused('second root');
    const attributes = readAttributes(body.slice(nameMatch[0].length));
    const element = resolveElement(nameMatch[0], stack[stack.length - 1] ?? null, attributes);
    checkElement(element, attributes, stack.length);
    if (element.namespace === SVG_NS && element.localName === 'style') element.css = [];
    rootSeen = true;
    if (selfClosing) continue;
    stack.push(element);
  }

  if (stack.length) throw new Refused('unclosed element');
  if (!rootSeen) throw new Refused('no root');
}

/** True when the SVG is a picture and nothing else. */
export function svgIsSafe(buffer: Buffer): boolean {
  return svgProblem(buffer) === null;
}

/** What is wrong with an SVG, for tests and logs (English, never shown to the owner), or null. */
export function svgProblem(buffer: Buffer): string | null {
  try {
    walk(documentText(buffer));
    return null;
  } catch (error) {
    if (error instanceof Refused) return error.message;
    return 'unreadable';
  }
}
