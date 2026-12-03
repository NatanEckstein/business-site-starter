import Link from 'next/link';
import { allContentTypes, entryPath } from '@core/content/registry';
import { listEntries, listRedirects } from '@core/content/entries';
import { getAdminSettings } from '@core/content/settings';
import { analyzeEntrySeo } from '@core/seo/entry';
import { PageHeader, Card, CardHeader, Badge, Callout } from '@core/admin/ui';
import { RedirectsManager } from '@core/admin/RedirectsManager';
import { requireAdmin } from '@core/auth/require-admin';

/**
 * SEO overview.
 *
 * A list of every page with its own score, so the owner can see at a glance
 * which pages still need a title or a description — rather than discovering it
 * page by page.
 */
export const dynamic = 'force-dynamic';
export const metadata = { title: 'קידום בגוגל · ניהול' };

export default async function SeoPage() {
  await requireAdmin();
  const [settings, redirects] = await Promise.all([getAdminSettings(), listRedirects()]);
  const routable = allContentTypes().filter((type) => type.route);

  const pages = (
    await Promise.all(
      routable.map(async (definition) => {
        const entries = await allEntries(definition.name);
        return entries.map((entry) => {
          const report = analyzeEntrySeo(entry);
          return {
            id: entry.id,
            type: definition.name,
            typeLabel: definition.label.singular,
            title: entry.title,
            path: entryPath(definition, entry.slug) ?? `/${entry.slug}`,
            status: entry.status,
            score: report.score,
            problems: report.problems,
          };
        });
      }),
    )
  ).flat();

  const needsWork = pages.filter((page) => page.score < 85).sort((a, b) => a.score - b.score);

  return (
    <>
      <PageHeader
        title="קידום בגוגל"
        description="כאן רואים אילו דפים מוכנים להופיע בחיפוש ואילו עדיין חסרים כותרת או תיאור."
      />

      {settings.seo?.noindexSite ? (
        <div className="mb-5">
          <Callout tone="danger" title="האתר מוסתר מגוגל">
            כל עוד ההגדרה הזו דלוקה, אף דף לא יופיע בתוצאות חיפוש. זה נכון לפני ההשקה – אחריה יש לכבות אותה
            במסך <Link href="/admin/settings" className="font-semibold underline">ההגדרות</Link>.
          </Callout>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[1.4fr_0.6fr]">
        <Card>
          <CardHeader
            title="דפים שדורשים טיפול"
            description={needsWork.length === 0 ? 'כל הדפים במצב טוב.' : 'הדפים מסודרים מהחלש לחזק.'}
          />
          {needsWork.length === 0 ? (
            <p className="py-6 text-center text-ink-muted">אין ממצאים. כל הדפים מוכנים.</p>
          ) : (
            <ul className="divide-y divide-line">
              {needsWork.map((page) => (
                <li key={page.id}>
                  <Link href={`/admin/content/${page.type}/${page.id}`} className="flex items-center gap-3 py-3 hover:bg-surface-alt">
                    <span className={`num flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
                      page.score >= 60 ? 'bg-warning' : 'bg-danger'
                    }`}>
                      {page.score}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink">{page.title}</span>
                      <span className="num block truncate text-xs text-ink-muted" dir="ltr">{page.path}</span>
                    </span>
                    <Badge tone={page.status === 'published' ? 'success' : 'neutral'}>
                      {page.status === 'published' ? 'מפורסם' : 'טיוטה'}
                    </Badge>
                    <span className="num shrink-0 text-xs text-ink-muted">{page.problems} ממצאים</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title="כל הדפים" />
            <ul className="space-y-1.5 text-sm">
              {pages.map((page) => (
                <li key={page.id} className="flex items-center gap-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${page.score >= 85 ? 'bg-success' : page.score >= 60 ? 'bg-warning' : 'bg-danger'}`} aria-hidden />
                  <Link href={`/admin/content/${page.type}/${page.id}`} className="min-w-0 flex-1 truncate hover:text-brand-700">
                    {page.title}
                  </Link>
                  <span className="num shrink-0 text-xs text-ink-muted">{page.score}</span>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader
              title="הפניות כתובות"
              description="כשכתובת של דף משתנה, ההפניה שומרת על הקישורים הישנים ועל המיקום בגוגל."
            />
            <RedirectsManager
              rows={redirects.map((r) => ({ ...r, note: r.note }))}
              destinations={pages.map((page) => ({ value: page.path, label: page.title }))}
            />
          </Card>
        </div>
      </div>
    </>
  );
}


async function allEntries(type: string) {
  const entries = [];
  for (let offset = 0; ; offset += 200) {
    const page = await listEntries(type, { status: 'all', limit: 200, offset });
    entries.push(...page.entries);
    if (entries.length >= page.total || page.entries.length === 0) break;
  }
  return entries;
}
