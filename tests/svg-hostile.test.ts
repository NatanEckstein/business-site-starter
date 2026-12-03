import { describe, expect, it } from 'vitest';
import { checkUpload, sniffMime } from '@core/media/upload-guard';
import { svgProblem } from '@core/media/svg';

/**
 * The SVG allow-list and the upload sniffer under hostile files.
 *
 * Each test asserts the secure behaviour. The first block holds bypass
 * attempts that are refused; the second holds the checker to a time budget —
 * a regular expression in it once burned minutes of CPU on a few kilobytes.
 */

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const svg = (inner: string, attrs = '') => `<svg ${NS}${attrs ? ` ${attrs}` : ''}>${inner}</svg>`;

describe('SVG allow-list bypass attempts are refused', () => {
  const attacks: Record<string, string> = {
    script: svg('<script>alert(1)</script>'),
    prefixedScript: '<svg xmlns:s="http://www.w3.org/2000/svg"><s:script>alert(1)</s:script></svg>',
    onloadUpper: svg('', 'ONLOAD="alert(1)"'),
    onloadEntityName: svg('', '&#111;nload="alert(1)"'),
    onInSvgNamespace: svg('', 'xmlns:s="http://www.w3.org/2000/svg" s:onload="alert(1)"'),
    onInInertNamespace: svg('<rect i:onclick="alert(1)"/>', 'xmlns:i="http://www.inkscape.org/namespaces/inkscape"'),
    foreignObject: svg('<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>'),
    xhtmlPrefixed: svg('<h:img xmlns:h="http://www.w3.org/1999/xhtml" src="x"/>'),
    mathml: svg('<m:math xmlns:m="http://www.w3.org/1998/Math/MathML"/>'),
    useDataSvg: svg('<use href="data:image/svg+xml,&lt;svg/&gt;"/>'),
    imageDataSvg: svg('<image href="data:image/svg+xml;base64,PHN2Zy8+"/>'),
    imageRemote: svg('<image href="https://evil.test/x.png"/>'),
    feImageRemote: svg('<filter><feImage href="https://evil.test/x.png"/></filter>'),
    xlinkJsEntity: svg('<a xlink:href="&#x6A;avascript:alert(1)"><rect/></a>', 'xmlns:xlink="http://www.w3.org/1999/xlink"'),
    hrefJsTab: svg('<a href="java&#9;script:alert(1)"><rect/></a>'),
    animateHref: svg('<a><animate attributeName="href" to="javascript:alert(1)"/><rect/></a>'),
    setXlinkHref: svg('<a><set attributeName="xlink:href" to="#a"/><rect/></a>'),
    setHrefEntity: svg('<a><set attributeName="hre&#x66;" to="#a"/><rect/></a>'),
    setStyle: svg('<rect><set attributeName="style" to="x"/></rect>'),
    styleImport: svg('<style>@import url(https://evil.test/x.css);</style>'),
    styleImportSplitByComment: svg('<style>@im<!-- x -->port "https://evil.test/x.css";</style>'),
    styleImportInCdata: svg('<style><![CDATA[@import "https://evil.test/x.css";]]></style>'),
    styleImportEntity: svg('<style>&#64;import "https://evil.test/x.css";</style>'),
    styleRemoteUrl: svg('<style>rect{fill:url(https://evil.test/x)}</style>'),
    styleCssEscape: svg('<style>rect{background:\\75rl(https://evil.test)}</style>'),
    fontFaceRemote: svg('<style>@font-face{font-family:x;src:url(https://evil.test/f.woff)}</style>'),
    styleAttrImageFn: svg('<rect style="fill:image(\'https://evil.test/x.png\')"/>'),
    styleAttrImageSet: svg('<rect style="background:image-set(\'https://evil.test/x.png\' 1x)"/>'),
    presentationUrl: svg('<rect filter="url(https://evil.test/f.svg#f)"/>'),
    markupInsideStyle: svg('<style><g/></style>'),
    doctypeEntity: `<!DOCTYPE svg [<!ENTITY x "y">]>${svg('&x;')}`,
    stylesheetPi: `<?xml-stylesheet href="https://evil.test/x.css"?>${svg('')}`,
    utf16Declared: `<?xml version="1.0" encoding="UTF-16"?>${svg('')}`,
    xmlBase: svg('', 'xml:base="https://evil.test/"'),
    defaultNamespaceXhtml: '<svg xmlns="http://www.w3.org/1999/xhtml"/>',
    duplicateAttribute: svg('', 'width="1" width="2"'),
    duplicateViaTwoPrefixes: svg('<a xlink:href="#a" x2:href="javascript:alert(1)"><rect/></a>', 'xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:x2="http://www.w3.org/1999/xlink"'),
    rootNotSvg: `<g ${NS}/>`,
    secondRoot: `${svg('')}${svg('')}`,
  };

  for (const [name, source] of Object.entries(attacks)) {
    it(`refuses ${name}`, () => {
      expect(svgProblem(Buffer.from(source)), source).not.toBeNull();
    });
  }

  it('refuses a UTF-16 file and an HTML file that only claims to be an image', () => {
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(svg('<script>alert(1)</script>'), 'utf16le')]);
    expect(checkUpload(utf16, 'image/svg+xml').ok).toBe(false);
    const html = Buffer.from('<!doctype html><html><script>alert(1)</script></html>');
    expect(sniffMime(html)).toBeNull();
    expect(checkUpload(html, 'image/png').ok).toBe(false);
  });

  it('types a GIF/HTML polyglot as a GIF (served inline only as an image, see media-route-hostile.test.ts)', () => {
    const polyglot = Buffer.from('GIF89a<html><script>alert(1)</script></html>');
    expect(checkUpload(polyglot, 'image/gif')).toMatchObject({ ok: true, mime: 'image/gif' });
  });
});

/**
 * DENIAL OF SERVICE IN THE CHECKER ITSELF.
 *
 * `checkCss` once matched `url(…)` with /url\s*\(\s*(['"]?)([^'")]*)\1\s*\)/g.
 * With an unquoted value the leading `\s*`, the body and the trailing `\s*`
 * all matched whitespace, so an unterminated `url(` followed by spaces
 * backtracked cubically: 2 KB took 2.4 s, 4 KB 19 s, and a 16 KB "logo" about
 * 20 minutes of a blocked event loop, under an 8 MB upload limit. The same
 * went for any attribute value (`checkValue` → `checkCss`). And
 * `resolveElement` copied the prefix→namespace map for every element, so N
 * declarations and M children cost N×M.
 *
 * A secure checker answers these in milliseconds; the thresholds below are
 * deliberately generous.
 */
describe('the SVG checker runs in bounded time', () => {
  function timed(source: string): { ms: number; ok: boolean } {
    const started = performance.now();
    const result = checkUpload(Buffer.from(source), 'image/svg+xml');
    return { ms: performance.now() - started, ok: result.ok };
  }

  it('an unterminated url( in a <style> element does not backtrack cubically', () => {
    const source = svg(`<style>url(${' '.repeat(2500)}</style>`);
    expect(source.length).toBeLessThan(3 * 1024);
    const { ms, ok } = timed(source);
    expect(ok).toBe(false);
    expect(ms, `checkUpload of a ${source.length}-byte SVG took ${Math.round(ms)} ms`).toBeLessThan(1000);
  }, 120_000);

  it('an unterminated url( in a presentation attribute does not backtrack cubically', () => {
    const source = svg(`<rect fill="url(${' '.repeat(2500)}"/>`);
    const { ms } = timed(source);
    expect(ms, `checkUpload of a ${source.length}-byte SVG took ${Math.round(ms)} ms`).toBeLessThan(1000);
  }, 120_000);

  it('many unterminated url( tokens are not quadratic', () => {
    const source = svg(`<style>${'url('.repeat(12_000)}</style>`);
    const { ms } = timed(source);
    expect(ms, `checkUpload of a ${source.length}-byte SVG took ${Math.round(ms)} ms`).toBeLessThan(1000);
  }, 120_000);

  it('namespace declarations are not copied once per element', () => {
    const declarations = Array.from({ length: 2500 }, (_, i) => `xmlns:p${i}="http://www.w3.org/2000/svg"`).join(' ');
    const source = svg('<g/>'.repeat(25_000), declarations);
    const { ms, ok } = timed(source);
    expect(ok).toBe(true);
    expect(ms, `checkUpload of a ${Math.round(source.length / 1024)} KB SVG took ${Math.round(ms)} ms`).toBeLessThan(1000);
  }, 120_000);
});
