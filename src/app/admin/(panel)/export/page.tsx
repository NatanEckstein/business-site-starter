import { requireAdmin } from '@core/auth/require-admin';
import { Card, CardHeader, PageHeader } from '@core/admin/ui';
import { Icon } from '@core/admin/icons';

/**
 * Data export: two plain downloads, both the owner's own data
 * (`@core/export/data`). The links are ordinary GET requests to the admin
 * API, which checks the session like every other admin call.
 */
export const dynamic = 'force-dynamic';
export const metadata = { title: 'ייצוא נתונים · ניהול' };

const DOWNLOADS = [
  {
    href: '/api/admin/v1/export/submissions',
    title: 'פניות (CSV)',
    body: 'כל הפניות שהגיעו מהאתר, שורה לכל פנייה, עם הסטטוס ועם השדות שמילא הפונה. נפתח ב-Excel וב-Google Sheets. כולל פרטים אישיים של פונים – שמרו את הקובץ במקום מוגן.',
  },
  {
    href: '/api/admin/v1/export/content',
    title: 'תוכן האתר (JSON)',
    body: 'הגדרות האתר, כל העמודים, השירותים והכתבות (כולל טיוטות) ורשימת קובצי המדיה עם הכתובת שלהם. גיבוי קריא ונקודת פתיחה להעברת התוכן למערכת אחרת. אין כרגע ייבוא חוזר של הקובץ לאתר.',
  },
];

export default async function ExportPage() {
  await requireAdmin();
  return (
    <>
      <PageHeader title="ייצוא נתונים" description="הורדה של המידע שלך, בפורמטים שאפשר לפתוח בלי המערכת." />
      <div className="grid gap-4 md:grid-cols-2">
        {DOWNLOADS.map((item) => (
          <Card key={item.href}>
            <CardHeader title={item.title} description={item.body} />
            <div className="px-5 pb-5">
              <a
                href={item.href}
                download
                className="inline-flex items-center gap-2 rounded bg-brand-600 px-4 py-2.5 font-semibold text-white hover:bg-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
              >
                <Icon name="download" size={17} />
                הורדה
              </a>
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
