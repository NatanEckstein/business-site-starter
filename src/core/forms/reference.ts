import type { FormDefinition } from './types';

/**
 * THE REFERENCE FORM.
 *
 * One form that asks for every kind a public form supports, with the options a
 * real form uses — required and optional, defaults, a unit, a step, choices
 * as a list and as buttons. It is not part of any client site: it is
 * registered only when `QA_FIXTURES=on` outside production, and shown at
 * `/qa/forms/qa-reference`, so the browser suite can send it with JavaScript
 * and without, and see what reaches the inbox and the e-mail.
 *
 * It is also the shortest complete example of the field contract
 * (`./fields.ts`) for anyone writing a form of their own.
 */
export const REFERENCE_FORM_KEY = 'qa-reference';

export const referenceForm: FormDefinition = {
  key: REFERENCE_FORM_KEY,
  label: 'טופס ייחוס (בדיקות)',
  description: 'כל סוגי השדות שטופס ציבורי תומך בהם. מוצג רק בסביבת בדיקות.',
  displayNameField: 'fullName',
  contactFields: ['phone', 'email'],
  submitLabel: 'שליחת טופס הייחוס',
  success: { title: 'טופס הייחוס נשלח', body: 'הפנייה נשמרה ותופיע בתיבת הפניות.' },
  consent: { requiredLabel: 'אני מאשר/ת שתחזרו אליי בעקבות הפנייה.' },
  notify: { email: true },
  antiSpam: { honeypot: true, minSeconds: 3, maxLinks: 2 },
  fields: [
    { kind: 'text', name: 'fullName', label: 'שם מלא', required: true, width: 'half', maxLength: 80 },
    { kind: 'phone', name: 'phone', label: 'טלפון', required: true, width: 'half', ltr: true },
    { kind: 'email', name: 'email', label: 'מייל', width: 'half', ltr: true },
    { kind: 'url', name: 'companySite', label: 'אתר העסק', width: 'half', ltr: true, placeholder: 'https://',
      help: 'אפשר גם בלי https://.' },
    { kind: 'number', name: 'rooms', label: 'מספר חדרים', required: true, width: 'half', min: 1, max: 12, integer: true },
    { kind: 'number', name: 'budget', label: 'תקציב משוער', width: 'half', min: 0, step: 500, unit: '₪', default: 5000 },
    { kind: 'date', name: 'startDate', label: 'תאריך התחלה רצוי', required: true, width: 'half' },
    { kind: 'date', name: 'visitAt', label: 'מועד לביקור', width: 'half', withTime: true },
    { kind: 'select', name: 'area', label: 'אזור', required: true, width: 'half',
      options: [
        { value: 'north', label: 'צפון' },
        { value: 'center', label: 'מרכז' },
        { value: 'south', label: 'דרום' },
      ] },
    { kind: 'select', name: 'contactTime', label: 'מתי נוח לחזור אליך', width: 'half', inline: true, default: 'any',
      options: [
        { value: 'morning', label: 'בוקר' },
        { value: 'evening', label: 'ערב' },
        { value: 'any', label: 'לא משנה' },
      ] },
    { kind: 'multiselect', name: 'services', label: 'השירותים שמעניינים אותך', required: true, width: 'full',
      help: 'אפשר לבחור כמה.',
      options: [
        { value: 'design', label: 'תכנון ועיצוב' },
        { value: 'build', label: 'ביצוע' },
        { value: 'maintenance', label: 'תחזוקה שוטפת' },
      ] },
    { kind: 'multiselect', name: 'extras', label: 'תוספות', width: 'full', default: ['warranty'],
      options: [
        { value: 'warranty', label: 'אחריות מורחבת' },
        { value: 'insurance', label: 'ביטוח' },
      ] },
    { kind: 'boolean', name: 'existingCustomer', label: 'אני כבר לקוח/ה', width: 'full' },
    { kind: 'boolean', name: 'newsletter', label: 'לשלוח לי סיכום במייל', width: 'full', default: true },
    { kind: 'boolean', name: 'termsAccepted', label: 'קראתי ואני מסכים/ה לתנאי השירות', required: true, width: 'full' },
    { kind: 'textarea', name: 'details', label: 'פרטים נוספים', rows: 4, maxLength: 2000 },
  ],
};
