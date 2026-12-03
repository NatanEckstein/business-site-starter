import { ImageResponse } from 'next/og';
import { type NextRequest, NextResponse } from 'next/server';
import { getSiteSettings } from '@core/content/settings';
import { prepareOgTitleLines, ogFontSize, toVisualOrder } from '@core/seo/og-text';
import { shareImageTitle } from '@core/seo/share-image';
import { loadShareImageFonts } from '@core/seo/share-image-fonts';
import { theme } from '@site/theme/tokens';
import { rateLimit, rlKey } from '@core/security/rate-limit';
import { clientIpHash } from '@core/util/request';

/**
 * Generated share image, 1200×630.
 *
 * A link shared to WhatsApp with no image looks broken, and most owners will
 * never upload one per page. This renders the page title over the brand colour
 * with the site's bundled fonts, so every share looks deliberate without anyone
 * doing anything — and an explicitly chosen image always wins over it.
 *
 * The fonts are the site's choice: `theme.fonts.shareImage` in
 * `src/site/theme/tokens.ts`, read and checked by `@core/seo/share-image-fonts`.
 * The layout follows the site's writing direction from Site Settings.
 *
 * `?path=` names the page; the title is the one that page is published with.
 * Nothing else in the query string is drawn.
 */
export const runtime = 'nodejs';

/**
 * Rendering an image is the most expensive thing this deployment does per
 * request — a database read, layout, rasterisation and a font. A crawler or a
 * bored attacker walking `?path=<random>` would otherwise turn a share image
 * into a way to spend the server's CPU.
 */
const OG_LIMIT = { limit: 60, windowMs: 60_000 } as const;

/**
 * Characters no declared font has are fetched by the renderer from Google
 * Fonts. The check in `site:check` covers what the site's languages need; this
 * says so in the server log when real content goes beyond it. Once per set of
 * characters, never the text itself.
 */
const reported = new Set<string>();
function reportUncovered(characters: string[]): void {
  const key = characters.join('');
  if (!key || reported.has(key) || reported.size > 100) return;
  reported.add(key);
  console.warn(
    `[og] אין גופן לתווים ${characters.map((c) => `"${c}" (U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')})`).join(', ')}; ` +
      'המחולל יוריד גופן חלופי מ-Google Fonts. הוסף קובץ שכולל אותם ל-theme.fonts.shareImage ב-src/site/theme/tokens.ts.',
  );
}

export async function GET(req: NextRequest) {
  const limited = await rateLimit({ key: rlKey('og', (await clientIpHash()) ?? 'anon'), ...OG_LIMIT });
  if (!limited.ok) {
    return new NextResponse(null, {
      status: 429,
      headers: { 'retry-after': String(Math.ceil(limited.retryAfterMs / 1000)), 'cache-control': 'no-store' },
    });
  }

  const settings = await getSiteSettings();
  // The page the image is for, never the words on it: the title is looked up
  // from what the site publishes. See `@core/seo/share-image`.
  const title = await shareImageTitle(req.nextUrl.searchParams.get('path'), settings);
  const subtitle = (settings.business?.tagline || settings.business?.name || '').slice(0, 80);

  const lines = prepareOgTitleLines(title);
  const size = ogFontSize(lines.length);
  const brand = /^#[0-9a-fA-F]{6}$/.test(settings.branding?.brandColor ?? '')
    ? settings.branding.brandColor
    : theme.colors.brand[800];
  const direction = settings.locale?.direction === 'ltr' ? 'ltr' : 'rtl';
  const align = direction === 'rtl' ? 'flex-end' : 'flex-start';
  const name = settings.business?.name ?? '';

  const fonts = await loadShareImageFonts(theme.fonts.shareImage);
  reportUncovered(fonts.uncovered([name, subtitle, ...lines].map((text) => ({ text, direction }))));

  return new ImageResponse(
    (
      <div
        style={{
          width: '1200px',
          height: '630px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '80px',
          alignItems: align,
          background: brand,
          color: '#ffffff',
          fontFamily: fonts.family,
        }}
      >
        <div style={{ display: 'flex', fontSize: 30, opacity: 0.75 }}>
          {toVisualOrder(name, direction)}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: align, gap: '8px', width: '100%' }}>
          {lines.map((line, index) => (
            <div key={index} style={{ display: 'flex', fontSize: size, lineHeight: 1.12, letterSpacing: '-1px' }}>
              {toVisualOrder(line, direction)}
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexDirection: direction === 'rtl' ? 'row-reverse' : 'row' }}>
          <div style={{ display: 'flex', width: '64px', height: '5px', background: '#ffffff', opacity: 0.85 }} />
          <div style={{ display: 'flex', fontSize: 26, opacity: 0.8 }}>{toVisualOrder(subtitle, direction)}</div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      fonts: fonts.fonts,
      headers: { 'cache-control': 'public, max-age=3600, s-maxage=86400' },
    },
  );
}
