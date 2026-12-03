/**
 * Loads `.env` and `.env.local` into `process.env` for standalone scripts.
 *
 * Next reads these files by itself, so the app has always seen them. A script
 * run through `tsx` does not — and without this, every script quietly fell back
 * to the development defaults in `src/core/env`. `npm run env:check` reported a
 * fully configured machine as empty, which is exactly the moment it is supposed
 * to be useful; worse, `npm run db:setup` pointed at a local SQLite file
 * instead of the database the operator had configured, and said nothing.
 *
 * Importing this module is the whole API: it runs on import. `env` builds
 * lazily on first read, so importing this anywhere in a script is enough — but
 * it goes first, because a reader should not have to know that.
 *
 * Precedence matches Next: a real environment variable always wins, then
 * `.env.local`, then `.env`. That keeps CI and hosting panels authoritative.
 */
import { existsSync, readFileSync } from 'node:fs';

function parse(text: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out.push([key, value]);
  }
  return out;
}

/**
 * The variables a file supplied rather than the shell — so a check that must
 * judge only what a deployment itself will have (`npm run env:check:deploy`
 * run with a production secrets file) can set this computer's values aside.
 */
export const filledFromFiles = new Set<string>();

export function loadEnvFiles(): string[] {
  // Read the shell's own keys once: anything already there stays untouched,
  // whichever file mentions it.
  const fromShell = new Set(Object.keys(process.env));
  const loaded: string[] = [];

  // Later files win over earlier ones, so `.env.local` is read last.
  for (const file of ['.env', '.env.local']) {
    if (!existsSync(file)) continue;
    loaded.push(file);
    for (const [key, value] of parse(readFileSync(file, 'utf8'))) {
      if (fromShell.has(key)) continue;
      process.env[key] = value;
      filledFromFiles.add(key);
    }
  }
  return loaded;
}

loadEnvFiles();
