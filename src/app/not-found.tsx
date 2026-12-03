import Link from 'next/link';

export const metadata = { title: 'הדף לא נמצא', robots: { index: false, follow: false } };

/**
 * 404. Useful rather than decorative: says what happened and offers the two or
 * three places the visitor most likely wanted.
 */
export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-container flex-col justify-center px-5 py-20">
      <p className="num text-sm font-semibold text-brand-600">404</p>
      <h1 className="mt-2 text-4xl">הדף הזה לא קיים</h1>
      <p className="mt-4 max-w-prose text-lg leading-relaxed text-ink-soft">
        ייתכן שהכתובת השתנתה או שהוקלדה לא נכון. אפשר לחזור לדף הבית או ליצור קשר ונעזור למצוא.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/" className="rounded bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-700">
          לדף הבית
        </Link>
        <Link href="/contact" className="rounded border border-line-strong px-5 py-3 font-semibold text-ink hover:border-brand-500">
          יצירת קשר
        </Link>
      </div>
    </div>
  );
}
