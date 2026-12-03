import { notFound, redirect } from 'next/navigation';
import { getContentType } from '@core/content/registry';
import { defaultDataFor } from '@core/content/fields';
import { getSiteSettings } from '@core/content/settings';
import { listEntries } from '@core/content/entries';
import { PageHeader } from '@core/admin/ui';
import { EntryEditor } from '@core/admin/EntryEditor';
import type { Entry } from '@core/content/types';
import { requireAdmin } from '@core/auth/require-admin';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ type: string }> };

export default async function NewEntryPage({ params }: Params) {
  await requireAdmin();
  const { type } = await params;
  const definition = getContentType(type);
  if (!definition) notFound();
  if (definition.kind === 'singleton') redirect(`/admin/content/${type}`);

  const [settings, siblings] = await Promise.all([
    getSiteSettings(),
    collectEntries(type),
  ]);

  const blank: Entry = {
    id: '', type, slug: '', title: '',
    data: defaultDataFor(definition.fields),
    seo: {}, status: 'draft', sortOrder: 0, featured: false, version: 1,
    hasUnpublishedChanges: true,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), publishedAt: null,
  };

  return (
    <>
      <PageHeader
        title={definition.admin?.createLabel ?? `${definition.label.singular} חדש`}
        description={definition.description}
        breadcrumb={[
          { label: 'ניהול', href: '/admin' },
          { label: definition.label.plural, href: `/admin/content/${type}` },
          { label: 'חדש' },
        ]}
      />
      <EntryEditor
        definition={definition}
        entry={blank}
        publicPath={null}
        siteName={settings.business?.name ?? ''}
        defaultShareImageId={settings.seo?.defaultShareImageUrl || null}
        otherTitles={siblings.map((item) => item.seo?.title ?? item.title)}
        isNew
      />
    </>
  );
}


async function collectEntries(type: string): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (let offset = 0; ; offset += 200) {
    const page = await listEntries(type, { status: 'all', limit: 200, offset });
    entries.push(...page.entries);
    if (entries.length >= page.total || page.entries.length === 0) break;
  }
  return entries;
}
