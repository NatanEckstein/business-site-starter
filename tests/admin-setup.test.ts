import { beforeAll, describe, expect, it } from 'vitest';
import { ensureSchemas } from '@core/db/client';
import { completeInitialSetup, findSettingsGaps, isInitialSetupComplete, saveSettingsGroup } from '@core/content/settings';
import { evaluateSetup } from '@core/content/setup';
import { siteSettingsDefaults, settingsGroups } from '@site/settings';
import { SYSTEM_ACTOR } from '@core/content/entries';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

beforeAll(async () => { await ensureSchemas(); });

describe('owner setup and attention', () => {
  it('treats the neutral business name as missing and counts only true requirements', () => {
    const progress = evaluateSetup(siteSettingsDefaults as unknown as Record<string, Record<string, unknown>>, settingsGroups, siteSettingsDefaults);
    expect(progress.complete).toBe(false);
    expect(progress.percent).toBe(0);
    expect(progress.gaps.some((gap) => gap.field === 'name' && gap.href.includes('field=name'))).toBe(true);
    expect(progress.gaps.some((gap) => gap.field === 'faviconUrl')).toBe(false);
    expect(progress.steps.map((step) => step.label)).toEqual(['פרטי העסק', 'מראה האתר', 'יצירת קשר', 'הופעה בגוגל', 'תפריטים']);
  });

  it('moves from a partial setup to completion, then keeps completion while a new gap appears', async () => {
    expect(await isInitialSetupComplete()).toBe(false);
    await expect(completeInitialSetup(SYSTEM_ACTOR)).rejects.toMatchObject({ code: 'validation_failed' });
    await saveSettingsGroup('business', { name: 'סטודיו בדיקה' }, SYSTEM_ACTOR);
    expect((await findSettingsGaps()).some((gap) => gap.field === 'name')).toBe(false);
    expect((await findSettingsGaps()).some((gap) => gap.group === 'contact')).toBe(true);
    await saveSettingsGroup('contact', { email: 'owner@example.com' }, SYSTEM_ACTOR);
    await saveSettingsGroup('seo', { defaultTitle: 'סטודיו בדיקה בירושלים', defaultDescription: 'שירות מקצועי באזור ירושלים.' }, SYSTEM_ACTOR);
    expect(await findSettingsGaps()).toEqual([]);
    await completeInitialSetup(SYSTEM_ACTOR);
    expect(await isInitialSetupComplete()).toBe(true);
    await saveSettingsGroup('contact', { email: '', phone: '', whatsapp: '' }, SYSTEM_ACTOR);
    expect((await findSettingsGaps()).some((gap) => gap.group === 'contact')).toBe(true);
    expect(await isInitialSetupComplete()).toBe(true);
  });
});

it('keeps Em Dash out of user-facing literals in site, admin and seed code', () => {
  const offenders: string[] = [];
  function scan(dir: string) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, item.name);
      if (item.isDirectory()) { scan(file); continue; }
      if (!/\.tsx?$/.test(file)) continue;
      const source = readFileSync(file, 'utf8');
      if (!source.includes('—')) continue;
      const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      function visit(node: ts.Node) {
        if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)
          || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node))
          && node.getText(ast).includes('—')) offenders.push(file);
        ts.forEachChild(node, visit);
      }
      visit(ast);
    }
  }
  scan('src');
  scan('scripts');
  expect(offenders).toEqual([]);
});
