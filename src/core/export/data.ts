import 'server-only';
import { desc, isNull, sql } from 'drizzle-orm';
import { adminDb, ensureAdminSchema } from '@core/db/client';
import * as admin from '@core/db/schema/admin';
import { allContentTypes } from '@core/content/registry';
import { listEntries } from '@core/content/entries';
import { getAdminSettings } from '@core/content/settings';
import { listMedia } from '@core/media/service';
import { presentSubmission } from '@core/forms/present';
import { getForm } from '@core/forms/registry';
import { writeAudit } from '@core/util/audit';
import type { Entry } from '@core/content/types';
import type { Actor } from '@core/content/entries';

/**
 * DATA EXPORT — the owner's own information, in formats they can use.
 *
 *   • Enquiries as CSV, which opens in Excel and Google Sheets with Hebrew
 *     intact (UTF-8 with a byte-order mark). One row per enquiry; the form's
 *     fields appear under the labels the form gives them.
 *   • Content as JSON: the site settings, every entry of every content type
 *     (drafts included, with their status) and the media library's index.
 *     A readable backup and a starting point for moving the content
 *     elsewhere. There is no importer for it in this template.
 *
 * Neither contains a secret, a session, a token or source code. Uploaded files
 * themselves stay in storage; the JSON lists them with their public address.
 */

const PAGE_SIZE = 200;
/** Ceiling that keeps a corrupt cursor from looping forever; hitting it is reported. */
const MAX_ROWS = 100_000;

async function collectAll<T>(read: (offset: number, limit: number) => Promise<{ rows: T[]; total: number }>): Promise<{ rows: T[]; total: number }> {
  const rows: T[] = [];
  let total = 0;
  for (let offset = 0; rows.length < MAX_ROWS; offset += PAGE_SIZE) {
    const page = await read(offset, PAGE_SIZE);
    total = page.total;
    rows.push(...page.rows);
    if (page.rows.length < PAGE_SIZE || rows.length >= total) break;
  }
  return { rows, total };
}

/**
 * RFC 4180 CSV with a UTF-8 BOM. A cell that starts with a character a
 * spreadsheet would read as a formula is prefixed with an apostrophe, so an
 * enquiry cannot run a formula on the owner's computer.
 */
export function toCsv(headers: string[], rows: Array<Array<string | number | boolean | null | undefined>>): string {
  const cell = (value: unknown): string => {
    const text = value == null ? '' : String(value);
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const lines = [headers.map(cell).join(',')];
  for (const row of rows) lines.push(row.map(cell).join(','));
  return `﻿${lines.join('\r\n')}`;
}

const STATUS_LABELS: Record<string, string> = {
  new: 'חדשה', in_progress: 'בטיפול', done: 'טופלה', irrelevant: 'לא רלוונטית', spam: 'ספאם',
};

export function submissionsCsv(rows: admin.SubmissionRow[]): string {
  // One column per field label, in the order the forms declare them; a value
  // stored under a field that was since removed keeps a column of its own.
  const columns: string[] = [];
  const presented = rows.map((row) => {
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(row.data) as Record<string, unknown>; } catch { /* keep the metadata */ }
    const fields = presentSubmission(getForm(row.formKey), data, { locale: 'he-IL' });
    const values = new Map<string, string>();
    for (const field of fields) {
      if (!columns.includes(field.label)) columns.push(field.label);
      values.set(field.label, field.lines.join('\n'));
    }
    return { row, values };
  });
  return toCsv(
    ['מזהה', 'טופס', 'תאריך', 'סטטוס', 'שם', 'פרטי קשר', 'נשלח מהעמוד', 'אישור דיוור', ...columns],
    presented.map(({ row, values }) => [
      row.id,
      getForm(row.formKey)?.label ?? row.formKey,
      row.createdAt.toISOString(),
      STATUS_LABELS[row.status] ?? row.status,
      row.displayName,
      row.contact,
      row.landingPage,
      row.consentMarketing ? 'כן' : '',
      ...columns.map((column) => values.get(column) ?? ''),
    ]),
  );
}

export async function buildSubmissionsCsv(actor?: Actor): Promise<{ filename: string; body: string; rows: number }> {
  await ensureAdminSchema();
  const { rows } = await collectAll(async (offset, limit) => {
    const page = await adminDb().select().from(admin.submissions)
      .where(isNull(admin.submissions.deletedAt))
      .orderBy(desc(admin.submissions.createdAt))
      .limit(limit).offset(offset);
    const [count] = await adminDb().select({ c: sql<number>`count(*)` }).from(admin.submissions)
      .where(isNull(admin.submissions.deletedAt));
    return { rows: page, total: Number(count?.c ?? 0) };
  });
  if (actor) {
    await writeAudit({
      actorType: actor.type, actorId: actor.id, action: 'export.submissions',
      entityType: 'export', changes: { rows: rows.length }, ipHash: actor.ipHash,
    });
  }
  return { filename: `submissions-${new Date().toISOString().slice(0, 10)}.csv`, body: submissionsCsv(rows), rows: rows.length };
}

export interface ContentExport {
  format: 'business-site-starter/content';
  version: 1;
  exportedAt: string;
  settings: unknown;
  contentTypes: Array<{ name: string; label: string; kind: string; count: number }>;
  entries: Record<string, Entry[]>;
  /** `decorative`: the empty alt text is the owner's choice, not a gap. */
  media: Array<{ id: string; url: string; alt: string; decorative: boolean; mimeType: string; originalName: string }>;
}

export async function buildContentJson(actor?: Actor): Promise<{ filename: string; body: string }> {
  await ensureAdminSchema();
  const out: ContentExport = {
    format: 'business-site-starter/content',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: await getAdminSettings(),
    contentTypes: [],
    entries: {},
    media: [],
  };
  for (const definition of allContentTypes()) {
    const { rows } = await collectAll(async (offset, limit) => {
      const page = await listEntries(definition.name, { status: 'all', limit, offset });
      return { rows: page.entries, total: page.total };
    });
    out.entries[definition.name] = rows;
    out.contentTypes.push({ name: definition.name, label: definition.label.plural, kind: definition.kind, count: rows.length });
  }
  const { rows: media } = await collectAll(async (offset, limit) => {
    const page = await listMedia({ limit, offset, visibility: 'public' });
    return { rows: page.items, total: page.total };
  });
  out.media = media.map((item) => ({
    id: item.id, url: item.url, alt: item.alt, decorative: item.decorative, mimeType: item.mimeType, originalName: item.originalName,
  }));
  if (actor) {
    await writeAudit({
      actorType: actor.type, actorId: actor.id, action: 'export.content',
      entityType: 'export', changes: { types: out.contentTypes.length }, ipHash: actor.ipHash,
    });
  }
  return { filename: `content-${new Date().toISOString().slice(0, 10)}.json`, body: JSON.stringify(out, null, 2) };
}
