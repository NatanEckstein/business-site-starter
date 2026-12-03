import { forms } from '@site/forms';
import { env } from '@core/env';
import { publicFieldProblems } from './fields';
import { referenceForm } from './reference';
import type { FormDefinition } from './types';

/**
 * The site's forms, and — only when `QA_FIXTURES=on` outside production — the
 * reference form the browser suite sends (`./reference.ts`). A site form with
 * the same key always wins.
 */
function registered(): FormDefinition[] {
  if (!env.qaFixtures || forms.some((form) => form.key === referenceForm.key)) return forms;
  return [...forms, referenceForm];
}

export function allForms(): FormDefinition[] {
  return registered();
}

export function getForm(key: string): FormDefinition | undefined {
  return registered().find((f) => f.key === key);
}

export function requireForm(key: string): FormDefinition {
  const form = getForm(key);
  if (!form) throw new Error(`טופס לא מוכר: ${key}`);
  return form;
}

/** Structural check, run by `npm run site:check`. */
export function validateForms(definitions: FormDefinition[] = forms): string[] {
  const problems: string[] = [];
  const keys = new Set<string>();
  for (const form of definitions) {
    if (!/^[a-z][a-z0-9-]*$/.test(form.key)) problems.push(`[${form.key}] מפתח טופס חייב להיות באנגלית קטנה.`);
    if (keys.has(form.key)) problems.push(`[${form.key}] מפתח הטופס מופיע פעמיים.`);
    keys.add(form.key);
    if (form.fields.length === 0) problems.push(`[${form.key}] לטופס אין שדות.`);
    if (form.displayNameField && !form.fields.some((f) => f.name === form.displayNameField)) {
      problems.push(`[${form.key}] displayNameField מפנה לשדה שלא קיים.`);
    }
    for (const name of form.contactFields ?? []) {
      if (!form.fields.some((f) => f.name === name)) problems.push(`[${form.key}] contactFields מפנה לשדה שלא קיים: ${name}`);
    }
    if (!form.fields.some((f) => f.required)) {
      problems.push(`[${form.key}] אין אף שדה חובה – כמעט תמיד טעות.`);
    }
    problems.push(...publicFieldProblems(form));
  }
  return problems;
}
