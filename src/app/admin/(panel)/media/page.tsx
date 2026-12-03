import { listMedia } from '@core/media/service';
import { storageLabel, storageMode } from '@core/media/storage';
import { PageHeader, Callout } from '@core/admin/ui';
import { MediaLibrary } from '@core/admin/MediaLibrary';
import { requireAdmin } from '@core/auth/require-admin';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'מדיה · ניהול' };

export default async function MediaPage() {
  await requireAdmin();
  const { items, total } = await listMedia({ limit: 48 });
  const mode = storageMode();

  return (
    <>
      <PageHeader title="מדיה" description="כל התמונות והקבצים של האתר, במקום אחד." />
      {mode !== 's3' ? (
        <div className="mb-5">
          <Callout tone={mode === 'none' ? 'danger' : 'warning'} title={`אחסון: ${storageLabel()}`}>
            {mode === 'none'
              ? 'לא הוגדר אחסון קבצים, ולכן אי אפשר להעלות תמונות. יש להגדיר שירות אחסון תואם S3.'
              : 'הקבצים נשמרים על המחשב המקומי. זה מתאים לפיתוח בלבד – בפרודקשן נדרש אחסון ענן.'}
          </Callout>
        </div>
      ) : null}
      <MediaLibrary items={items} total={total} />
    </>
  );
}
