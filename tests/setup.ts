import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * Test environment.
 *
 * Each run gets its own pair of SQLite files, so tests touch real SQL — the
 * part most likely to break — without sharing state or needing a server.
 */
const dir = mkdtempSync(path.join(tmpdir(), 'site-platform-test-'));

// `NODE_ENV` is typed read-only, but the suite needs it set before any module
// reads it.
const environment = process.env as Record<string, string>;

environment.APP_ENV = 'development';
environment.NODE_ENV = 'test';
environment.SITE_URL = 'https://test.example.com';
environment.SESSION_SECRET = 'test-session-secret-that-is-long-enough-123456'; // secret-scan: allow — fake value for tests
environment.CONTENT_DB_URL = `file:${path.join(dir, 'public.db')}`;
environment.ADMIN_DB_URL = `file:${path.join(dir, 'admin.db')}`;
environment.ADMIN_EMAILS = 'owner@example.com, second@example.com';
environment.DISABLE_RATE_LIMIT = 'false';
