/**
 * Structural check of the SITE layer: content types, forms and routes.
 *
 * This is the guard rail for an agent building a client site. It catches a
 * broken content type, a form with no required field, a route that points
 * nowhere, or a palette whose text fails WCAG contrast — before any of it
 * reaches a visitor.
 */
import './lib/load-env';
import { validateRegistry } from '../src/core/content/registry';
import { validateForms } from '../src/core/forms/registry';
import { contentTypes } from '../src/site/content-types';
import { settingsGroups, siteSettingsDefaults } from '../src/site/settings';
import { staticRoutes, staticRouteNoindexSetting, staticRouteTitleSetting } from '../src/site/routes';
import { themeContrastProblems } from '../src/site/theme/contrast';
import { theme } from '../src/site/theme/tokens';
import { offeredLanguages, shareImageFontProblems } from '../src/core/seo/share-image-fonts';
import { accessibilityChecks } from '../src/site/accessibility-checks';
import axe from 'axe-core';
import { NOT_FOUND_TEMPLATE, pageTemplates } from '../tests/e2e/helpers/discovery';
import { accessibilityChecksProblems } from './qa/accessibility-checks';

function main(): void {
  const problems: string[] = [];

  for (const problem of validateRegistry(contentTypes)) {
    problems.push(`[content-type: ${problem.type}] ${problem.message}`);
  }
  for (const problem of validateForms()) problems.push(`[form] ${problem}`);

  // Every settings field must have a default, or a fresh clone renders `undefined`.
  const defaults = siteSettingsDefaults as unknown as Record<string, Record<string, unknown>>;
  for (const group of settingsGroups) {
    const groupDefaults = defaults[group.key];
    if (!groupDefaults) {
      problems.push(`[settings] לקבוצה "${group.key}" אין ערכי ברירת מחדל.`);
      continue;
    }
    for (const field of group.fields) {
      if (!(field.name in groupDefaults)) {
        problems.push(`[settings: ${group.key}] לשדה "${field.name}" אין ערך ברירת מחדל.`);
      }
    }
    for (const key of Object.keys(groupDefaults)) {
      if (!group.fields.some((field) => field.name === key)) {
        problems.push(`[settings: ${group.key}] הערך "${key}" קיים בברירות המחדל אך אין לו שדה בממשק.`);
      }
    }
  }

  for (const route of staticRoutes) {
    if (!route.startsWith('/')) problems.push(`[routes] נתיב לא תקין: ${route}`);
  }

  // The fixed pages' title and "hide from search" switches name fields of the
  // staticSeo settings group; a typo would silently fall back to the default.
  const staticSeoFields = new Set(settingsGroups.find((group) => group.key === 'staticSeo')?.fields.map((field) => field.name) ?? []);
  for (const [name, map] of [['staticRouteTitleSetting', staticRouteTitleSetting], ['staticRouteNoindexSetting', staticRouteNoindexSetting]] as const) {
    for (const [route, field] of Object.entries(map)) {
      if (!staticRoutes.includes(route)) problems.push(`[routes] ${name}: הנתיב ${route} אינו ב-staticRoutes.`);
      if (!staticSeoFields.has(field)) problems.push(`[routes] ${name}: אין שדה "${field}" בקבוצת ההגדרות staticSeo.`);
    }
  }

  // Text the visitor cannot read is a defect like any other: every pair of
  // design tokens the site puts together is measured (src/site/theme/contrast.ts).
  for (const finding of themeContrastProblems()) {
    problems.push(`[contrast] ${finding.name}: ${finding.ratio.toFixed(2)}:1 במקום ${finding.minimum}:1 לפחות. התאם את הצבע ב-src/site/theme/tokens.ts.`);
  }

  // The share image draws with the files in theme.fonts.shareImage. Every
  // language the owner can switch the site to, and the default texts the image
  // shows until the owner replaces them, must be drawable from those files —
  // otherwise the image fetches a font from Google while it renders, or fails.
  const notes: string[] = [];
  const direction = siteSettingsDefaults.locale.direction === 'ltr' ? 'ltr' : 'rtl';
  const drawnByDefault = [
    { label: 'שם העסק בברירת המחדל', text: siteSettingsDefaults.business.name },
    { label: 'המשפט המגדיר בברירת המחדל', text: siteSettingsDefaults.business.tagline },
    { label: 'כותרת ברירת המחדל לשיתוף', text: siteSettingsDefaults.seo.defaultTitle },
    ...Object.entries(staticRouteTitleSetting).map(([route, field]) => ({
      label: `כותרת העמוד ${route} בברירת המחדל`,
      text: siteSettingsDefaults.staticSeo[field],
    })),
  ].filter((entry) => entry.text).map((entry) => ({ ...entry, direction }) as const);
  const shareImageFonts = shareImageFontProblems({
    files: theme.fonts.shareImage,
    languages: offeredLanguages(),
    texts: drawnByDefault,
  });
  for (const problem of shareImageFonts.problems) problems.push(`[share-image-fonts] ${problem.message}`);
  notes.push(...shareImageFonts.notes.map((note) => `[share-image-fonts] ${note}`));

  // What the accessibility checks are told about this site must stay true:
  // every exception has a reason and a review date, every skip names a template.
  for (const problem of accessibilityChecksProblems(accessibilityChecks, {
    templates: [...pageTemplates().map((template) => template.pattern), NOT_FOUND_TEMPLATE.pattern],
    rules: axe.getRules().map((rule) => rule.ruleId),
    today: new Date().toISOString().slice(0, 10),
  })) {
    problems.push(`[accessibility-checks] ${problem}`);
  }

  console.info(`סוגי תוכן: ${contentTypes.length} · קבוצות הגדרות: ${settingsGroups.length} · נתיבים קבועים: ${staticRoutes.length}`);

  for (const note of notes) console.info(`  הערה: ${note}`);
  if (problems.length) {
    console.error(`\nנמצאו ${problems.length} בעיות:`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.info('שכבת ה-site תקינה.');
}

main();
