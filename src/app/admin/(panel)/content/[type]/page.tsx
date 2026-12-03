import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getContentType } from '@core/content/registry';
import { getSingleton, listEntries } from '@core/content/entries';
import { PageHeader } from '@core/admin/ui';
import { EntryList } from '@core/admin/EntryList';
import { requireAdmin } from '@core/auth/require-admin';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ type: string }> };

export async function generateMetadata({ params }: Params) {
  const { type } = await params;
  const definition = getContentType(type);
  return { title: definition ? `${definition.label.plural} · ניהול` : 'ניהול' };
}

export default async function ContentTypePage({ params }: Params) {
  await requireAdmin();
  const { type } = await params;
  const definition = getContentType(type);
  if (!definition) notFound();

  // A singleton has exactly one entry — go straight to editing it.
  if (definition.kind === 'singleton') {
    const entry = await getSingleton(type);
    redirect(`/admin/content/${type}/${entry.id}`);
  }

  const { entries, total } = await listEntries(type, { status: 'all', limit: 50 });

  return (
    <>
      <PageHeader
        title={definition.label.plural}
        description={definition.description}
        actions={
          <Link
            href={`/admin/content/${type}/new`}
            className="rounded bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700"
          >
            {definition.admin?.createLabel ?? `${definition.label.singular} חדש`}
          </Link>
        }
      />
      <EntryList definition={definition} entries={entries} total={total} />
    </>
  );
}
