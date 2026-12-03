import type { NextRequest } from 'next/server';

/**
 * Bounded request bodies.
 *
 * `req.json()` and `req.text()` buffer whatever arrives. A route that reads a
 * body without a ceiling is an out-of-memory away from a caller who sends a
 * large one, and `content-length` is only a claim — a chunked request does not
 * make one at all. The body is therefore counted as it arrives and abandoned
 * the moment it exceeds the limit.
 */

/** Generous ceiling for a JSON body: an entry with 200 KB of rich text and its history fits many times over. */
export const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

/**
 * Read a request body, giving up the moment it exceeds `maxBytes`. Returns null
 * when it does, so the caller answers 413 instead of buffering the rest.
 */
export async function readBounded(req: NextRequest | Request, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(req.headers.get('content-length') ?? 0);
  if (declared > maxBytes) return null;
  const body = req.body;
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

export class BodyTooLargeError extends Error {
  constructor() {
    super('body too large');
    this.name = 'BodyTooLargeError';
  }
}

/** A body a browser sends from a plain HTML form. */
export function isFormBody(req: NextRequest | Request): boolean {
  return /^\s*(application\/x-www-form-urlencoded|multipart\/form-data)\b/i.test(req.headers.get('content-type') ?? '');
}

/**
 * Parse a form body (`application/x-www-form-urlencoded` or
 * `multipart/form-data`) within the ceiling. Returns null when it is not a
 * form; throws `BodyTooLargeError` past the ceiling, counted as it arrives
 * rather than buffered by `formData()`.
 */
export async function readFormData(req: NextRequest | Request, maxBytes: number): Promise<FormData | null> {
  const raw = await readBounded(req, maxBytes);
  if (raw === null) throw new BodyTooLargeError();
  try {
    return await new Response(new Uint8Array(raw), { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData();
  } catch {
    return null;
  }
}

/**
 * Parse a JSON object body. Returns null when the body is not a JSON object;
 * throws `BodyTooLargeError` when it exceeds the ceiling, which `withAdmin`
 * turns into a 413.
 */
export async function readJsonObject(req: NextRequest | Request, maxBytes = MAX_JSON_BODY_BYTES): Promise<Record<string, unknown> | null> {
  const raw = await readBounded(req, maxBytes);
  if (raw === null) throw new BodyTooLargeError();
  if (raw.length === 0) return null;
  try {
    const value = JSON.parse(raw.toString('utf8')) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
