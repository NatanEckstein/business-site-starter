import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { brotliDecompressSync, inflateSync } from 'node:zlib';

/**
 * The bundled webfonts are sent to every visitor, so their licence has to go
 * with them: the SIL Open Font License lets them be bundled with the site
 * provided each copy carries the copyright notice and the licence text.
 *
 * These tests read what each font file says about itself, its copyright and
 * its release, and hold `public/fonts/` to it. A font swapped for another
 * family or a newer release cannot ship with a missing or stale licence.
 */

const FONT_DIR = 'public/fonts';
const FONT_FILE = /\.(woff2?|ttf|otf)$/i;

/**
 * The OFL 1.1 terms from PREAMBLE to the end, whitespace collapsed and an em
 * dash read as `--`. Every family's OFL.txt shares them; only the copyright
 * lines above them differ. The same digest as SPDX's reference `OFL-1.1.txt`.
 */
const OFL_11_TERMS_SHA256 = '65a67a379d9157a5d3e26b95313206afe983db9743688fc98d9545c9f24bbe7d';

/** WOFF2's table tags by index (WOFF2 spec, section 5.1). */
const WOFF2_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep',
  'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE',
  'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt',
  'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar',
  'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

/** The `name` table of a TrueType/OpenType, WOFF or WOFF2 file. */
function nameTable(file: string): Buffer {
  const data = readFileSync(file);
  const signature = data.toString('latin1', 0, 4);

  if (signature === 'wOF2') {
    if (data.toString('latin1', 4, 8) === 'ttcf') throw new Error(`${file}: font collections are not expected here`);
    const tableCount = data.readUInt16BE(12);
    const compressedLength = data.readUInt32BE(20);
    let at = 48;
    const base128 = () => {
      let value = 0;
      for (let i = 0; i < 5; i++) {
        const byte = data[at++]!;
        value = value * 128 + (byte & 0x7f);
        if (!(byte & 0x80)) return value;
      }
      throw new Error(`${file}: malformed WOFF2 table directory`);
    };
    // The tables are one Brotli stream, in directory order, each at its stored
    // (possibly transformed) length.
    let offset = 0;
    let name: { offset: number; length: number } | undefined;
    for (let i = 0; i < tableCount; i++) {
      const flags = data[at++]!;
      let tag = WOFF2_TAGS[flags & 0x3f];
      if ((flags & 0x3f) === 63) {
        tag = data.toString('latin1', at, at + 4);
        at += 4;
      }
      const version = flags >> 6;
      const originalLength = base128();
      const transformed = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0;
      const length = transformed ? base128() : originalLength;
      if (tag === 'name') name = { offset, length };
      offset += length;
    }
    if (!name) throw new Error(`${file}: no name table`);
    const tables = brotliDecompressSync(data.subarray(at, at + compressedLength));
    return tables.subarray(name.offset, name.offset + name.length);
  }

  if (signature === 'wOFF') {
    const tableCount = data.readUInt16BE(12);
    for (let i = 0; i < tableCount; i++) {
      const at = 44 + i * 20;
      if (data.toString('latin1', at, at + 4) !== 'name') continue;
      const offset = data.readUInt32BE(at + 4);
      const stored = data.subarray(offset, offset + data.readUInt32BE(at + 8));
      return stored.length < data.readUInt32BE(at + 12) ? inflateSync(stored) : stored;
    }
    throw new Error(`${file}: no name table`);
  }

  const tableCount = data.readUInt16BE(4);
  for (let i = 0; i < tableCount; i++) {
    const at = 12 + i * 16;
    if (data.toString('latin1', at, at + 4) !== 'name') continue;
    const offset = data.readUInt32BE(at + 8);
    return data.subarray(offset, offset + data.readUInt32BE(at + 12));
  }
  throw new Error(`${file}: no name table`);
}

/** Name records by ID, in the Windows/Unicode/US-English entries every font carries. */
function fontNames(file: string): Map<number, string> {
  const table = nameTable(file);
  const count = table.readUInt16BE(2);
  const strings = table.readUInt16BE(4);
  const names = new Map<number, string>();
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 12;
    const [platform, encoding, language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((field) =>
      table.readUInt16BE(at + field),
    ) as [number, number, number, number, number, number];
    if (platform !== 3 || encoding !== 1 || language !== 0x409) continue;
    const utf16be = Buffer.from(table.subarray(strings + offset, strings + offset + length));
    names.set(id, utf16be.swap16().toString('utf16le'));
  }
  return names;
}

const collapse = (text: string) => text.replace(/—/g, '--').replace(/\s+/g, ' ').trim();
const read = (file: string) => readFileSync(path.join(FONT_DIR, file), 'utf8');

const fontFiles = readdirSync(FONT_DIR).filter((file) => FONT_FILE.test(file)).sort();
const licenceFiles = readdirSync(FONT_DIR).filter((file) => /^OFL-.+\.txt$/.test(file)).sort();

/** `public/fonts/LICENSE.txt`, split into one block per family ("Family — Version x"). */
const familySections = read('LICENSE.txt')
  .split(/\n\s*\n(?=\S)/)
  .filter((section) => / — Version \S+$/.test(section.split('\n')[0]!.trim()));

describe('bundled font licences', () => {
  it('finds the bundled fonts and their licences', () => {
    expect(fontFiles.length).toBeGreaterThan(0);
    expect(licenceFiles.length).toBeGreaterThan(0);
    expect(familySections.length).toBeGreaterThan(0);
  });

  it.each(licenceFiles)('%s is the complete, unaltered OFL 1.1', (file) => {
    const text = read(file);
    expect(text).toContain('This Font Software is licensed under the SIL Open Font License, Version 1.1.');
    const terms = collapse(text.slice(text.indexOf('PREAMBLE')));
    expect(createHash('sha256').update(terms).digest('hex'), `${file} does not carry the full OFL 1.1 terms`).toBe(
      OFL_11_TERMS_SHA256,
    );
  });

  it.each(fontFiles)('%s ships with the licence and copyright notice it declares', (file) => {
    const names = fontNames(path.join(FONT_DIR, file));
    const copyright = names.get(0) ?? '';
    const release = (names.get(5) ?? '').split(';')[0]!.trim();

    expect(names.get(14) ?? names.get(13), `${file} does not declare the OFL`).toMatch(
      /scripts\.sil\.org\/OFL|openfontlicense\.org|Open Font License/,
    );
    expect(release, `${file} has no version`).toMatch(/^Version \d/);

    // The licence file starts with exactly the copyright the font embeds.
    const licence = licenceFiles.find(
      (candidate) => collapse(read(candidate).split('This Font Software is licensed')[0]!) === collapse(copyright),
    );
    expect(
      licence,
      `No OFL-*.txt in ${FONT_DIR} starts with the copyright ${file} embeds. Add the family's upstream OFL.txt, unmodified:\n${copyright}`,
    ).toBeDefined();

    // The index lists the file under its family, the release it is, and that licence.
    const listed = new RegExp(`(^|\\s)${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);
    const section = familySections.find((candidate) => listed.test(candidate));
    expect(section, `${file} is not listed in ${FONT_DIR}/LICENSE.txt`).toBeDefined();
    expect(section!.split('\n')[0], `${file} is ${release}; LICENSE.txt says otherwise`).toMatch(
      new RegExp(` — ${release.replace(/\./g, '\\.')}\\s*$`),
    );
    expect(section).toMatch(new RegExp(`Licence:\\s+${licence!.replace(/\./g, '\\.')}\\s*\\n`));
  });
});
