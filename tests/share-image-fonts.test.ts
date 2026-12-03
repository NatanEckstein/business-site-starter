import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setRequestContext } from './helpers/route-harness';
import { decodePng, draw, watchNetwork } from './helpers/share-image';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { NextRequest } from 'next/server';
import { ensureSchemas } from '@core/db/client';
import { saveSettingsGroup } from '@core/content/settings';
import { SYSTEM_ACTOR, createEntry, publishEntry } from '@core/content/entries';
import {
  drawnCharacters,
  inspectFont,
  loadShareImageFonts,
  readShareImageFont,
  shareImageFontProblems,
} from '@core/seo/share-image-fonts';
import { toVisualOrder } from '@core/seo/og-text';
import * as ogRoute from '../src/app/og/route';

/**
 * The share image (`/og`) draws with the font files the site lists in
 * `theme.fonts.shareImage`. The renderer reads TTF, OTF and WOFF, cannot read
 * WOFF2 or a variable font, and fetches a font from Google for any character
 * no file has. These tests hold the site's list to that, for the languages the
 * site offers, and then draw real images — a file that merely exists and maps
 * the right characters can still stop the renderer.
 *
 * This file tests the checks and the route, on the reference site
 * (vitest.config.ts). The fonts this site declares are held to them in
 * tests/site-share-image-fonts.test.ts.
 */

const FONTS = path.join('public', 'fonts');
const font = (file: string) => readFileSync(path.join(FONTS, file));

// ── Helpers: the network, font files ─────────────────────────────────────────

let network: ReturnType<typeof watchNetwork> | undefined;
afterEach(() => {
  network?.restore();
  network = undefined;
});

function sfntTables(data: Buffer): Map<string, Buffer> {
  const tables = new Map<string, Buffer>();
  for (let i = 0; i < data.readUInt16BE(4); i++) {
    const at = 12 + i * 16;
    const offset = data.readUInt32BE(at + 8);
    tables.set(data.toString('latin1', at, at + 4), data.subarray(offset, offset + data.readUInt32BE(at + 12)));
  }
  return tables;
}

const pad = (buffer: Buffer) => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4)]);

/** A TrueType file from its tables. */
function buildSfnt(tables: Map<string, Buffer>): Buffer {
  const tags = [...tables.keys()].sort();
  const header = Buffer.alloc(12 + tags.length * 16);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(tags.length, 4);
  const chunks: Buffer[] = [];
  let offset = header.length;
  tags.forEach((tag, i) => {
    const table = tables.get(tag)!;
    header.write(tag, 12 + i * 16, 'latin1');
    header.writeUInt32BE(offset, 12 + i * 16 + 8);
    header.writeUInt32BE(table.length, 12 + i * 16 + 12);
    chunks.push(pad(table));
    offset += pad(table).length;
  });
  return Buffer.concat([header, ...chunks]);
}

/** The same font as a WOFF 1.0 file, tables compressed with zlib. */
function buildWoff(tables: Map<string, Buffer>): Buffer {
  const tags = [...tables.keys()].sort();
  const header = Buffer.alloc(44 + tags.length * 20);
  header.write('wOFF', 0, 'latin1');
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt16BE(tags.length, 12);
  header.writeUInt32BE(buildSfnt(tables).length, 16);
  const chunks: Buffer[] = [];
  let offset = header.length;
  tags.forEach((tag, i) => {
    const original = tables.get(tag)!;
    const compressed = deflateSync(original);
    const stored = compressed.length < original.length ? compressed : original;
    const at = 44 + i * 20;
    header.write(tag, at, 'latin1');
    header.writeUInt32BE(offset, at + 4);
    header.writeUInt32BE(stored.length, at + 8);
    header.writeUInt32BE(original.length, at + 12);
    chunks.push(pad(stored));
    offset += pad(stored).length;
  });
  header.writeUInt32BE(offset, 8);
  return Buffer.concat([header, ...chunks]);
}

/** Heebo Bold with a real `fvar` table (one weight axis): a variable font, as far as any reader can tell. */
function variableFont(): Buffer {
  const tables = sfntTables(font('heebo-700.ttf'));
  const fvar = Buffer.alloc(36);
  fvar.writeUInt16BE(1, 0); // version 1.0
  fvar.writeUInt16BE(16, 4); // axes at 16
  fvar.writeUInt16BE(2, 6);
  fvar.writeUInt16BE(1, 8); // one axis
  fvar.writeUInt16BE(20, 10);
  fvar.writeUInt16BE(0, 12); // no named instances
  fvar.writeUInt16BE(8, 14);
  fvar.write('wght', 16, 'latin1');
  fvar.writeInt32BE(100 * 65536, 20);
  fvar.writeInt32BE(700 * 65536, 24);
  fvar.writeInt32BE(900 * 65536, 28);
  fvar.writeUInt16BE(0, 32);
  fvar.writeUInt16BE(256, 34);
  tables.set('fvar', fvar);
  return buildSfnt(tables);
}

/** A project root holding just these font files, for the file-level checks. */
function rootWith(files: Record<string, Buffer>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'share-image-fonts-'));
  mkdirSync(path.join(root, FONTS), { recursive: true });
  for (const [name, data] of Object.entries(files)) writeFileSync(path.join(root, FONTS, name), data);
  return root;
}

const messages = (check: { problems: Array<{ message: string }> }) => check.problems.map((problem) => problem.message);

// ── What the renderer can read ──────────────────────────────────────────────

describe('reading a font file the way the renderer does', () => {
  it('identifies a static TrueType file and the characters it has', () => {
    const facts = inspectFont(font('heebo-700.ttf'));
    expect(facts.format).toBe('truetype');
    expect(facts.variable).toBe(false);
    for (const char of 'אתA9₪…') expect(facts.codePoints.has(char.codePointAt(0)!), char).toBe(true);
    expect(facts.codePoints.has('ب'.codePointAt(0)!)).toBe(false);
  });

  it('reads WOFF as well, and the renderer draws from a WOFF file with no download', async () => {
    const woff = buildWoff(sfntTables(font('heebo-700.ttf')));
    const facts = inspectFont(woff);
    expect(facts.format).toBe('woff');
    expect(facts.codePoints).toEqual(inspectFont(font('heebo-700.ttf')).codePoints);

    network = watchNetwork();
    await draw([{ name: 'from-woff', data: woff }], [toVisualOrder('שלום עולם — Hello 2026')]);
    expect(network.requests).toEqual([]);
  });

  it('refuses WOFF2, which the renderer cannot read, and says which formats it can', async () => {
    await expect(draw([{ name: 'woff2', data: font('heebo-hebrew.woff2') }], ['x'])).rejects.toThrow(/signature/i);

    const problem = readShareImageFont('heebo-hebrew.woff2');
    expect('kind' in problem && problem.kind).toBe('format');
    expect('message' in problem && problem.message).toMatch(/TTF, OTF או WOFF/);
    expect('message' in problem && problem.message).toContain('theme.fonts.shareImage');
  });

  it('refuses a variable font before the renderer fails on it', async () => {
    const variable = variableFont();
    expect(inspectFont(variable).variable).toBe(true);
    // The reason for the refusal. If this starts drawing, the renderer has
    // learned to read variable fonts and the refusal can be lifted.
    await expect(draw([{ name: 'variable', data: variable }], ['x'])).rejects.toThrow();

    const root = rootWith({ 'variable.ttf': variable });
    const problem = readShareImageFont('variable.ttf', root);
    expect('kind' in problem && problem.kind).toBe('variable');
    await expect(loadShareImageFonts(['variable.ttf'], root)).rejects.toThrow(/גופן משתנה/);
  });

  it('names a missing file, and anything that is not a plain file name', async () => {
    const root = rootWith({});
    expect(readShareImageFont('nothing-here.ttf', root)).toMatchObject({ kind: 'missing' });
    expect(readShareImageFont('../secret.ttf', root)).toMatchObject({ kind: 'name' });
    await expect(loadShareImageFonts(['nothing-here.ttf'], root)).rejects.toThrow(/public\/fonts\/nothing-here\.ttf/);
    await expect(loadShareImageFonts([], root)).rejects.toThrow(/theme\.fonts\.shareImage/);
  });
});

// ── The check follows the site, not a fixed list ────────────────────────────

describe('what the check asks of the fonts follows what the site offers', () => {
  it('asks a font without Arabic for nothing Arabic while the site does not offer Arabic', () => {
    expect(messages(shareImageFontProblems({ files: ['heebo-700.ttf'], languages: ['he-IL', 'en-US'] }))).toEqual([]);

    const withArabic = shareImageFontProblems({ files: ['heebo-700.ttf'], languages: ['he-IL', 'en-US', 'ar-IL'] });
    expect(withArabic.problems.map((problem) => [problem.kind, problem.language])).toEqual([['language', 'ar']]);
    expect(withArabic.problems[0]!.message).toContain('בערבית');
    expect(withArabic.problems[0]!.message).toContain('src/site/settings.ts');
  });

  it('lets files complement each other: Hebrew from one, Arabic from the next, in either order', () => {
    const arabicOnly = shareImageFontProblems({ files: ['vazirmatn-700.ttf'], languages: ['he-IL', 'ar-IL'] });
    expect(arabicOnly.problems.map((problem) => problem.language)).toEqual(['he']);

    for (const files of [['heebo-700.ttf', 'vazirmatn-700.ttf'], ['vazirmatn-700.ttf', 'heebo-700.ttf']]) {
      expect(messages(shareImageFontProblems({ files, languages: ['he-IL', 'en-US', 'ar-IL'] })), files.join(' + ')).toEqual([]);
    }
  });

  it('asks for a character only when something draws it', () => {
    const plain = shareImageFontProblems({ files: ['vazirmatn-700.ttf'], languages: ['ar-IL'] });
    expect(messages(plain)).toEqual([]);

    const withHebrew = shareImageFontProblems({
      files: ['vazirmatn-700.ttf'],
      languages: ['ar-IL'],
      texts: [{ label: 'שם העסק', text: 'مطعم שלום', direction: 'rtl' }],
    });
    expect(withHebrew.problems).toHaveLength(1);
    expect(withHebrew.problems[0]!.kind).toBe('text');
    expect(withHebrew.problems[0]!.missing!.map((code) => String.fromCodePoint(code)).sort()).toEqual([...'ולםש'].sort());
  });

  it('checks what is drawn, after shaping: an Arabic letter in each of its forms', () => {
    const drawn = drawnCharacters('مرحبا', 'rtl');
    // Initial meem, final reh, initial hah, medial beh, final alef — not the letters as typed.
    expect([...drawn].sort()).toEqual([0xfe8e, 0xfe92, 0xfea3, 0xfeae, 0xfee3]);
  });

  it('reports a language it has no sample for as a note, not a failure', () => {
    const check = shareImageFontProblems({ files: ['heebo-700.ttf'], languages: ['ru-RU', 'he-IL'] });
    expect(check.problems).toEqual([]);
    expect(check.notes.join('\n')).toContain('"ru"');
  });

  it('needs at least one file', () => {
    expect(shareImageFontProblems({ files: [], languages: ['he-IL'] }).problems.map((problem) => problem.kind)).toEqual(['none']);
  });
});

// ── The real route, in each language ────────────────────────────────────────

describe('the generated share image in each language the site offers', () => {
  beforeAll(async () => {
    await ensureSchemas();
  });

  let visitor = 0;
  const CASES = [
    { key: 'he', language: 'he-IL', ogLocale: 'he_IL', direction: 'rtl', name: 'סטודיו לדוגמה', title: 'עיצוב גינות ב-Tel Aviv משנת 2015, החל מ-₪1,200' },
    { key: 'en', language: 'en-US', ogLocale: 'en_US', direction: 'ltr', name: 'Example Studio', title: 'Garden design in Tel Aviv since 2015, from ₪1,200' },
    { key: 'ar', language: 'ar-IL', ogLocale: 'ar_IL', direction: 'rtl', name: 'استوديو المثال', title: 'خدمات تصميم الحدائق في الناصرة منذ 2015 (جديد)' },
  ] as const;

  it.each(CASES)('draws a $key site’s image from the bundled fonts, aligned to its direction', async (site) => {
    await saveSettingsGroup('locale', { language: site.language, ogLocale: site.ogLocale, direction: site.direction }, SYSTEM_ACTOR);
    await saveSettingsGroup('business', { name: site.name, tagline: site.name }, SYSTEM_ACTOR);
    const entry = await createEntry('post', { slug: `share-font-${site.key}`, title: site.title, data: { excerpt: 'x', body: 'x' } }, SYSTEM_ACTOR);
    await publishEntry(entry.id, SYSTEM_ACTOR);

    network = watchNetwork();
    setRequestContext({ headers: { host: 'test.example.com', 'x-forwarded-for': `198.51.100.${++visitor}` } });
    const response = await ogRoute.GET(new NextRequest(`https://test.example.com/og?path=/blog/share-font-${site.key}`));
    expect(response.status).toBe(200);
    const image = decodePng(Buffer.from(await response.arrayBuffer()));
    expect(network.requests, 'a font was fetched while drawing').toEqual([]);

    expect([image.width, image.height]).toEqual([1200, 630]);
    // The page has 80px of padding: right-to-left text ends at the right edge, left-to-right starts at the left.
    for (const [top, bottom] of [[80, 130], [180, 460]] as const) {
      const ink = image.inkColumns(top, bottom);
      expect(ink, `no text drawn in rows ${top}–${bottom}`).not.toBeNull();
      if (site.direction === 'rtl') expect(ink!.right).toBeGreaterThan(1100);
      else expect(ink!.left).toBeLessThan(100);
    }
  });
});
