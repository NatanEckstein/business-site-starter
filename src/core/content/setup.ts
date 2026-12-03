import type { SettingsGroup, SiteSettings } from '@site/settings';

type Values = Record<string, Record<string, unknown>>;

export interface SetupGap {
  group: string;
  groupLabel: string;
  field: string;
  label: string;
  why: string;
  href: string;
}

export function isConfigured(value: unknown, missingValues: readonly unknown[] = []): boolean {
  if (value == null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && value.length === 0)) return false;
  return !missingValues.includes(value);
}

/** Shared owner setup and attention rules. Optional and recommended values do not block launch. */
export function evaluateSetup(
  values: Values,
  groups: SettingsGroup[],
  defaults: SiteSettings,
) {
  const gaps: SetupGap[] = [];
  const steps = groups.filter((group) => group.setupOrder != null).map((group) => {
    const groupValues = values[group.key] ?? {};
    const required = group.fields.filter((field) => field.setup === 'required');
    let total = required.length + (group.setupAnyOf?.length ?? 0);
    let done = 0;
    for (const field of required) {
      if (isConfigured(groupValues[field.name], field.setupMissingValues)) {
        done++;
      } else {
        gaps.push({
          group: group.key, groupLabel: group.label, field: field.name, label: field.label,
          why: field.help ?? 'מלא את הפרט כדי להשלים את הגדרת האתר.',
          href: `/admin/settings?group=${group.key}&field=${field.name}`,
        });
      }
    }
    for (const fields of group.setupAnyOf ?? []) {
      if (fields.some((name) => isConfigured(groupValues[name]))) {
        done++;
      } else {
        const field = group.fields.find((item) => item.name === fields[0]);
        gaps.push({
          group: group.key, groupLabel: group.label, field: fields[0] ?? '',
          label: fields.map((name) => group.fields.find((item) => item.name === name)?.label ?? name).join(' / '),
          why: 'בחר לפחות דרך אחת שבה לקוחות יוכלו ליצור איתך קשר.',
          href: `/admin/settings?group=${group.key}&field=${field?.name ?? ''}`,
        });
      }
    }
    // A step with nothing required is not "done" before anyone set anything in
    // it: only once one of its values differs from the site's default.
    const defaultsOf = (defaults as unknown as Record<string, Record<string, unknown>>)[group.key] ?? {};
    const touched = group.fields.some((field) => isConfigured(groupValues[field.name])
      && JSON.stringify(groupValues[field.name]) !== JSON.stringify(defaultsOf[field.name]));
    return { key: group.key, label: group.label, done, total, complete: total > 0 ? done === total : touched };
  });
  const total = steps.reduce((sum, step) => sum + step.total, 0);
  const done = steps.reduce((sum, step) => sum + step.done, 0);
  return { steps, gaps, done, total, percent: total ? Math.round(done / total * 100) : 100, complete: done === total };
}
