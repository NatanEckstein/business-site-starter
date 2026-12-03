
/**
 * How maintenance timing is said to the owner, on the server (the attention
 * list) and in the browser (the System screen) alike. No `server-only`.
 */

/** "5 דקות", "שעתיים", "3 ימים". */
export function hebrewDuration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return 'פחות מדקה';
  if (minutes === 1) return 'דקה';
  if (minutes < 60) return `${minutes} דקות`;
  const hours = Math.floor(minutes / 60);
  if (hours === 1) return 'שעה';
  if (hours === 2) return 'שעתיים';
  if (hours < 48) return `${hours} שעות`;
  const days = Math.floor(hours / 24);
  return days === 2 ? 'יומיים' : `${days} ימים`;
}

/** "לפני 5 דקות". */
export function hebrewAgo(ms: number): string {
  return `לפני ${hebrewDuration(ms)}`;
}

/** "כל שעה", "פעם ביום", "כל 3 שעות", "כל 30 דקות". */
export function cadence(minutes: number): string {
  if (minutes === 60) return 'כל שעה';
  if (minutes === 1440) return 'פעם ביום';
  if (minutes % 60 === 0) return `כל ${minutes / 60} שעות`;
  return `כל ${minutes} דקות`;
}
