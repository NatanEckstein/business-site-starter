import { expect } from 'vitest';
import { createElement } from 'react';
import { ImageResponse } from 'next/og';
import { inflateSync } from 'node:zlib';

/**
 * What the share-image tests draw with and look at: the renderer the `/og`
 * route uses, the PNG it writes, and the network it must not reach. Shared by
 * tests/share-image-fonts.test.ts (the engine) and
 * tests/site-share-image-fonts.test.ts (this site's fonts).
 */

/** Records every http(s) request and refuses it; `data:` URLs (the renderer's own WebAssembly) pass. */
export function watchNetwork() {
  const real = globalThis.fetch;
  const requests: string[] = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (/^https?:/i.test(url)) {
      requests.push(url);
      return Promise.reject(new Error('No network in this test'));
    }
    return real(input, init);
  }) as typeof fetch;
  return { requests, restore: () => { globalThis.fetch = real; } };
}

/** Draws lines with these fonts, the way the route does. Resolves to the PNG, or rejects with the renderer's error. */
export async function draw(fonts: Array<{ name: string; data: Buffer }>, lines: string[]): Promise<Buffer> {
  const element = createElement(
    'div',
    { style: { display: 'flex', flexDirection: 'column', width: '1200px', height: '630px', padding: '40px', background: '#264063', color: '#fff', fontFamily: fonts.map((f) => f.name).join(', ') } },
    ...lines.map((line, index) => createElement('div', { key: index, style: { display: 'flex', fontSize: 28 } }, line)),
  );
  const response = new ImageResponse(element, {
    width: 1200,
    height: 630,
    fonts: fonts.map((f) => ({ name: f.name, data: f.data, weight: 400 as const, style: 'normal' as const })),
  });
  return Buffer.from(await response.arrayBuffer());
}

/** RGBA pixels of a PNG as resvg writes it (8-bit RGBA, not interlaced). */
export function decodePng(png: Buffer) {
  let at = 8;
  let width = 0;
  let height = 0;
  const idat: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      expect([body[8], body[9], body[12]], 'expected 8-bit RGBA, not interlaced').toEqual([8, 6, 0]);
    }
    if (type === 'IDAT') idat.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x]!;
      const left = x >= 4 ? pixels[y * stride + x - 4]! : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
      const corner = x >= 4 && y > 0 ? pixels[(y - 1) * stride + x - 4]! : 0;
      const paeth = () => {
        const p = left + up - corner;
        const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
        return a <= b && a <= c ? left : b <= c ? up : corner;
      };
      const predictor = [0, left, up, (left + up) >> 1, paeth()][filter]!;
      pixels[y * stride + x] = (value + predictor) & 0xff;
    }
  }
  return {
    width,
    height,
    /** Leftmost and rightmost column with white text in rows [top, bottom). */
    inkColumns(top: number, bottom: number): { left: number; right: number } | null {
      let left = width;
      let right = -1;
      for (let y = top; y < bottom; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * stride + x * 4;
          if (pixels[i]! > 200 && pixels[i + 1]! > 200 && pixels[i + 2]! > 200) {
            left = Math.min(left, x);
            right = Math.max(right, x);
          }
        }
      }
      return right < 0 ? null : { left, right };
    },
  };
}
