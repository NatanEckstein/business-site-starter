/**
 * What an unexpected error may say in a server log.
 *
 * Not its message. A failed database query is reported by Drizzle as
 * `Failed query: <sql>\nparams: <every bound value>`, so the message of an
 * error raised while creating a session carries the session id and the
 * address, and one raised while saving an enquiry carries the enquiry. The
 * name, the driver's code (`SQLITE_CANTOPEN`, `ECONNREFUSED`, …) and the
 * opening of a failed statement say what kind of failure it was and where,
 * which is what an operator needs to start looking, and they never contain a
 * value. Other messages are no safer: V8's `JSON.parse` quotes the input it
 * could not parse.
 */
export function errorSummary(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current !== 'object') {
      parts.push(typeof current);
      break;
    }
    const { name, code, query } = current as { name?: unknown; code?: unknown; query?: unknown };
    const label = typeof name === 'string' && /^[\w.$-]{1,60}$/.test(name) ? name : 'Error';
    let part = typeof code === 'string' && /^[\w.-]{1,60}$/.test(code) ? `${label}(${code})` : label;
    // Drizzle keeps the statement apart from its values, and binds every value
    // as a placeholder, so the statement's opening says which table without
    // saying what was in the row.
    if (typeof query === 'string') part += ` [${query.replace(/\s+/g, ' ').slice(0, 80)}]`;
    parts.push(part);
    current = (current as { cause?: unknown }).cause;
  }
  return parts.join(' <- ') || 'unknown';
}
