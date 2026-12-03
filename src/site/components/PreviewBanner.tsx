/**
 * Shown only while an admin is previewing a draft. It exists so nobody
 * mistakes a preview for the live site — and so leaving it is one click.
 */
export function PreviewBanner({ path }: { path: string }) {
  return (
    <div className="sticky top-0 z-50 bg-warning px-4 py-2 text-center text-sm font-medium text-white">
      <span>אתה צופה בתצוגה מקדימה של טיוטה. המבקרים באתר עדיין לא רואים את זה.</span>
      <a href={`/api/preview/exit?to=${encodeURIComponent(path)}`} className="ms-3 underline underline-offset-2">
        יציאה מהתצוגה
      </a>
    </div>
  );
}
