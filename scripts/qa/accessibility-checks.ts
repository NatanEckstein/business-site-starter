/**
 * Is `src/site/accessibility-checks.ts` still telling the truth?
 *
 * Run by `npm run site:check`. An exception without a reason, past its
 * review date, naming a rule axe does not have, or meant to last more than a
 * year; a skipped template that no longer exists; an extra address that is
 * not an address — each is a check quietly narrowed, so each is a problem.
 */
import type { AccessibilityChecks } from '../../src/site/accessibility-checks';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function accessibilityChecksProblems(
  config: AccessibilityChecks,
  context: { templates: string[]; rules: string[]; today: string },
): string[] {
  const problems: string[] = [];
  const reasoned = (reason: string | undefined) => typeof reason === 'string' && reason.trim().length >= 10;

  if (!Number.isInteger(config.samplesPerTemplate) || config.samplesPerTemplate < 1) {
    problems.push('samplesPerTemplate חייב להיות מספר שלם, 1 לפחות.');
  }
  for (const extra of config.extraPaths) {
    if (!extra.path.startsWith('/')) problems.push(`extraPaths: "${extra.path}" אינה כתובת באתר (צריכה להתחיל ב-/).`);
    if (!reasoned(extra.reason)) problems.push(`extraPaths: לכתובת ${extra.path} חסרה סיבה.`);
  }
  for (const skip of config.skipTemplates) {
    if (!context.templates.includes(skip.pattern)) problems.push(`skipTemplates: אין תבנית ${skip.pattern} (התבניות: ${context.templates.join(', ')}).`);
    if (!reasoned(skip.reason)) problems.push(`skipTemplates: לתבנית ${skip.pattern} חסרה סיבה, ומה בודקים במקום.`);
  }

  const latest = new Date(`${context.today}T00:00:00Z`);
  latest.setUTCFullYear(latest.getUTCFullYear() + 1);
  const yearFromToday = latest.toISOString().slice(0, 10);
  for (const exception of config.exceptions) {
    const name = `exceptions: ${exception.rule}${exception.paths?.length ? ` ב-${exception.paths.join(', ')}` : ''}`;
    if (!context.rules.includes(exception.rule)) problems.push(`${name}: axe-core אינו מכיר כלל בשם הזה.`);
    if (!reasoned(exception.reason)) problems.push(`${name}: חסרה סיבה – מה לא תקין, למה אי אפשר לתקן עכשיו, ומה המבקר יכול לעשות במקום.`);
    for (const path of exception.paths ?? []) if (!path.startsWith('/')) problems.push(`${name}: "${path}" אינה כתובת או תבנית באתר.`);
    if (!DAY.test(exception.reviewBy)) problems.push(`${name}: reviewBy צריך להיות תאריך בצורה YYYY-MM-DD.`);
    else if (exception.reviewBy < context.today) problems.push(`${name}: תאריך הבדיקה החוזרת (${exception.reviewBy}) עבר, ולכן החריג כבר לא חל והבדיקה נכשלת שוב. תקנו, או החליטו מחדש ועדכנו את הסיבה והתאריך.`);
    else if (exception.reviewBy > yearFromToday) problems.push(`${name}: חריג נקבע לשנה לכל היותר (עד ${yearFromToday}).`);
  }
  return problems;
}
