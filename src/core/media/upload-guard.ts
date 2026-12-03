import { svgIsSafe } from './svg';

/**
 * Upload validation. Nothing here trusts the filename or the browser-declared
 * content type: the decision is made from the file's own bytes. An SVG is also
 * read as the XML document it is and held to an allowlist (`./svg`).
 */

export { svgIsSafe } from './svg';

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

export const ALLOWED_IMAGE_MIME = [
  'image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'image/svg+xml',
] as const;

export const ALLOWED_DOCUMENT_MIME = ['application/pdf'] as const;

export type AllowedMime = (typeof ALLOWED_IMAGE_MIME)[number] | (typeof ALLOWED_DOCUMENT_MIME)[number];

/** Identify a file from its magic bytes. Returns null for anything unknown. */
export function sniffMime(buffer: Buffer): AllowedMime | null {
  if (buffer.length < 12) return null;
  const hex = buffer.subarray(0, 12).toString('hex').toLowerCase();

  if (hex.startsWith('ffd8ff')) return 'image/jpeg';
  if (hex.startsWith('89504e470d0a1a0a')) return 'image/png';
  if (hex.startsWith('474946383761') || hex.startsWith('474946383961')) return 'image/gif';
  if (hex.startsWith('25504446')) return 'application/pdf';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('ascii');
    if (brand.startsWith('avif') || brand.startsWith('avis')) return 'image/avif';
  }
  // SVG is text; look for an <svg root inside the opening bytes.
  const head = buffer.subarray(0, 512).toString('utf8').trimStart();
  if (head.startsWith('<?xml') || head.startsWith('<svg')) {
    if (/<svg[\s>]/i.test(buffer.subarray(0, 2048).toString('utf8'))) return 'image/svg+xml';
  }
  return null;
}

/** Intrinsic dimensions, read from the header. Null when not derivable. */
export function imageDimensions(buffer: Buffer, mime: string): { width: number; height: number } | null {
  try {
    if (mime === 'image/png' && buffer.length > 24) {
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }
    if (mime === 'image/gif' && buffer.length > 10) {
      return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
    }
    if (mime === 'image/jpeg') {
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) { offset += 1; continue; }
        const marker = buffer[offset + 1]!;
        const length = buffer.readUInt16BE(offset + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: buffer.readUInt16BE(offset + 5), width: buffer.readUInt16BE(offset + 7) };
        }
        offset += 2 + length;
      }
      return null;
    }
    if (mime === 'image/webp' && buffer.length > 30) {
      const format = buffer.subarray(12, 16).toString('ascii');
      if (format === 'VP8X') return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
      if (format === 'VP8 ') return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
      if (format === 'VP8L') {
        const bits = buffer.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
      return null;
    }
    if (mime === 'image/svg+xml') {
      const text = buffer.subarray(0, 2048).toString('utf8');
      const viewBox = /viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/i.exec(text);
      if (viewBox) return { width: Math.round(Number(viewBox[1])), height: Math.round(Number(viewBox[2])) };
      const w = /\swidth\s*=\s*["'](\d+)/i.exec(text);
      const h = /\sheight\s*=\s*["'](\d+)/i.exec(text);
      if (w && h) return { width: Number(w[1]), height: Number(h[1]) };
    }
  } catch {
    /* a malformed header is simply "unknown dimensions" */
  }
  return null;
}

export interface UploadCheck {
  ok: boolean;
  /** Hebrew message, safe to show the person uploading. */
  error?: string;
  mime?: AllowedMime;
  dimensions?: { width: number; height: number } | null;
}

export function checkUpload(
  buffer: Buffer,
  declaredMime: string,
  options: { allow?: readonly string[]; maxBytes?: number } = {},
): UploadCheck {
  const allow = options.allow ?? ALLOWED_IMAGE_MIME;
  const maxBytes = options.maxBytes ?? MAX_UPLOAD_BYTES;

  if (buffer.length === 0) return { ok: false, error: 'הקובץ ריק.' };
  if (buffer.length > maxBytes) {
    return { ok: false, error: `הקובץ גדול מדי. המקסימום הוא ${Math.round(maxBytes / 1024 / 1024)}MB.` };
  }

  const sniffed = sniffMime(buffer);
  if (!sniffed) return { ok: false, error: 'סוג הקובץ אינו נתמך.' };
  if (!allow.includes(sniffed)) return { ok: false, error: `סוג הקובץ ${sniffed} אינו מורשה כאן.` };

  const normalizedDeclared = declaredMime === 'image/jpg' ? 'image/jpeg' : declaredMime;
  if (normalizedDeclared && normalizedDeclared !== sniffed) {
    return { ok: false, error: 'תוכן הקובץ אינו תואם לסיומת שלו.' };
  }
  if (sniffed === 'image/svg+xml' && !svgIsSafe(buffer)) {
    return { ok: false, error: 'קובץ ה-SVG מכיל קוד פעיל ולכן נחסם. שמור אותו מחדש כתמונה סטטית.' };
  }

  return { ok: true, mime: sniffed, dimensions: imageDimensions(buffer, sniffed) };
}

export function extensionFor(mime: string): string {
  return (
    {
      'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif',
      'image/gif': 'gif', 'image/svg+xml': 'svg', 'application/pdf': 'pdf',
    }[mime] ?? 'bin'
  );
}
