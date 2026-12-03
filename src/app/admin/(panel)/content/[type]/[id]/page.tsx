import { notFound } from 'next/navigation';
import { getContentType, entryPath } from '@core/content/registry';
import { getEntry, listEntries, listVersions } from '@core/content/entries';
import { getSiteSettings } from '@core/content/settings';
import { PageHeader, Card, CardHeader } from '@core/admin/ui';
import { EntryEditor } from '@core/admin/EntryEditor';
import { VersionHistory } from '@core/admin/VersionHistory';
import type { Entry } from '@core/content/types';
import { requireAdmin } from '@core/auth/require-admin';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ type: string; id: string }> };

export default async function EntryEditorPage({ params }: Params) {
  await requireAdmin();
  const { type, id } = await params;
  const definition = getContentType(type);
  if (!definition) notFound();

  const entry = await getEntry(id);
  if (!entry || entry.type !== type) notFound();

  const [settings, siblings, rawVersions] = await Promise.all([
    getSiteSettings(),
    collectEntries(type),
    listVersions(id),
  ]);
  const versions = rawVersions;

  const otherTitles = siblings
    .filter((item) => item.id !== id)
    .map((item) => item.seo?.title ?? item.title);

  return (
    <>
      <PageHeader
        title={entry.title || definition.label.singular}
        description={definition.description}
        breadcrumb={[
          { label: 'ניהול', href: '/admin' },
          { label: definition.label.plural, href: `/admin/content/${type}` },
          { label: entry.title || 'עריכה' },
        ]}
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_18rem]">
        <EntryEditor
          definition={definition}
          entry={entry}
          publicPath={entryPath(definition, entry.slug)}
          siteName={settings.business?.name ?? ''}
          defaultShareImageId={settings.seo?.defaultShareImageUrl || null}
          otherTitles={otherTitles}
        />

        {/* Clear of the editor's fixed save bar on a phone, where this panel comes last. */}
        <aside className="space-y-5 pb-24 xl:pb-0 xl:pt-1">
          <Card>
            <CardHeader title="היסטוריית שינויים" description="כל שמירה נשמרת. אפשר לחזור לגרסה קודמת." />
            <VersionHistory
              type={type}
              entryId={id}
              entryVersion={entry.version}
              versions={versions}
              current={{ title: entry.title, slug: entry.slug, data: entry.data, seo: entry.seo, featured: entry.featured }}
              fieldLabels={Object.fromEntries(definition.fields.map((field) => [field.name, field.label]))}
            />
          </Card>
        </aside>
      </div>
    </>
  );
}


/**
 * Sibling titles, for the "another page already uses this title" warning.
 *
 * Only a sample: the warning is a nudge, not a uniqueness constraint, and
 * loading every entry of the type — with its whole JSON payload — on every
 * editor open is a cost that grows with the site and buys nothing after the
 * first few hundred comparisons. A blog with five thousand posts should not
 * read five thousand rows to open one of them.
 */
const TITLE_SAMPLE = 500;

async function collectEntries(type: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (let offset = 0; offset < TITLE_SAMPLE; offset += 200) {
    const page = await listEntries(type, { status: 'all', limit: 200, offset });
    entries.push(...page.entries);
    if (entries.length >= page.total || page.entries.length === 0) break;
  }
  return entries;
}
