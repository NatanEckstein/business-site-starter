import { afterEach, describe, expect, it } from 'vitest';
import { decodePng, draw, watchNetwork } from './helpers/share-image';
import {
  SHARE_IMAGE_LANGUAGES,
  loadShareImageFonts,
  offeredLanguages,
  readShareImageFont,
  shareImageFontProblems,
} from '@core/seo/share-image-fonts';
import { toVisualOrder } from '@core/seo/og-text';
import { siteSettingsDefaults } from '@site/settings';
import { staticRouteTitleSetting } from '@site/routes';
import { theme } from '@site/theme/tokens';

/**
 * THIS SITE'S SHARE-IMAGE FONTS.
 *
 * The fonts in `theme.fonts.shareImage` against what this site offers: the
 * languages in its settings (`offeredLanguages()` reads them through the
 * engine) and the texts the image draws until the owner replaces them. How
 * fonts are read and checked is tests/share-image-fonts.test.ts.
 */

let network: ReturnType<typeof watchNetwork> | undefined;
afterEach(() => {
  network?.restore();
  network = undefined;
});

/** The texts the image draws until the owner replaces them, as site:check gathers them. */
function defaultTexts() {
  const direction = siteSettingsDefaults.locale.direction === 'ltr' ? ('ltr' as const) : ('rtl' as const);
  return [
    { label: 'business name', text: siteSettingsDefaults.business.name, direction },
    { label: 'tagline', text: siteSettingsDefaults.business.tagline, direction },
    { label: 'default title', text: siteSettingsDefaults.seo.defaultTitle, direction },
    ...Object.values(staticRouteTitleSetting).map((field) => ({ label: field, text: siteSettingsDefaults.staticSeo[field], direction })),
  ].filter((entry) => entry.text);
}

const messages = (check: { problems: Array<{ message: string }> }) => check.problems.map((problem) => problem.message);

// ── This site's choice ──────────────────────────────────────────────────────

describe('the share-image fonts this site declares', () => {
  it('are files the renderer can read', () => {
    expect(theme.fonts.shareImage.length).toBeGreaterThan(0);
    for (const file of theme.fonts.shareImage) {
      const read = readShareImageFont(file);
      expect('message' in read ? read.message : '', file).toBe('');
    }
  });

  it('cover every language the owner can choose, and the texts drawn until the owner replaces them', () => {
    const check = shareImageFontProblems({ files: theme.fonts.shareImage, languages: offeredLanguages(), texts: defaultTexts() });
    expect(messages(check)).toEqual([]);
  });

  it.each(offeredLanguages())('draw everything %s needs, with no font fetched while drawing', async (language) => {
    const known = SHARE_IMAGE_LANGUAGES[language.split('-')[0]!];
    if (!known) return; // site:check reports a language it has no sample for
    const loaded = await loadShareImageFonts(theme.fonts.shareImage);
    const visual = toVisualOrder(known.sample, known.direction);
    const lines = visual.match(/[^]{1,48}/gu) ?? [];

    network = watchNetwork();
    const png = await draw(loaded.fonts, lines).catch((error: Error) => {
      throw new Error(
        `The share image cannot draw ${known.name} with ${theme.fonts.shareImage.join(', ')}: ${error.message}. ` +
          'A font can map the right characters and still stop the renderer (some Arabic fonts use substitution rules it does not support). ' +
          'Choose another static TTF/OTF/WOFF file in theme.fonts.shareImage (src/site/theme/tokens.ts).',
      );
    });
    expect(network.requests, `fonts fetched while drawing ${known.name}`).toEqual([]);
    expect(decodePng(png).width).toBe(1200);
  });
});
