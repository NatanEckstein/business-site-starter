import type { Field } from './fields';

/**
 * Field definitions → JSON Schema, for the machine-readable descriptions the
 * site publishes: the OpenAPI document of the admin API and the schema an AI
 * tool asks for before writing an entry. Derived from the same declaration as
 * the validator, so neither can describe a field the site does not have.
 *
 * Descriptive, not authoritative: the Zod schema in `./schema` is still the one
 * validator every write goes through.
 */

type Json = Record<string, unknown>;

export function fieldJsonSchema(field: Field): Json {
  switch (field.kind) {
    case 'number':
      return { type: 'number', description: field.help };
    case 'boolean':
      return { type: 'boolean', description: field.help };
    case 'multiselect':
      return { type: 'array', items: { type: 'string', enum: field.options.map((o) => o.value) }, description: field.help };
    case 'select':
      return { type: 'string', enum: field.options.map((o) => o.value), description: field.help };
    case 'gallery':
      return { type: 'array', items: { type: 'string' }, description: 'מזהי קבצים מספריית המדיה' };
    case 'media':
      return { type: ['string', 'null'], description: 'מזהה קובץ מספריית המדיה' };
    case 'link':
      return { type: 'object', properties: { label: { type: 'string' }, href: { type: 'string' } } };
    case 'list':
      return { type: 'array', items: objectSchema(field.of), description: field.help };
    case 'group':
      return { ...objectSchema(field.of), description: field.help };
    case 'relation':
      return field.many
        ? { type: 'array', items: { type: 'string' }, description: `ids of ${field.to}` }
        : { type: ['string', 'null'], description: `id of ${field.to}` };
    case 'json':
      return { description: field.help };
    default:
      return { type: 'string', description: field.help };
  }
}

export function objectSchema(fields: Field[]): Json {
  return {
    type: 'object',
    properties: Object.fromEntries(fields.map((field) => [field.name, fieldJsonSchema(field)])),
    required: fields.filter((field) => field.required).map((field) => field.name),
  };
}

/** The `data` object of one content type. */
export function contentDataJsonSchema(fields: Field[]): Json {
  return objectSchema(fields);
}
