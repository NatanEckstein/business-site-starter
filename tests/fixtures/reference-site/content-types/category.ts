// Test fixture: part of the reference site's content types (see ./index.ts),
// not `src/site/content-types/category.ts`.
import type { ContentTypeDefinition } from '@core/content/types';

/**
 * CATEGORY — topics that group blog posts. Each published category has its
 * own page at /blog/category/[slug] listing its posts.
 */
export const category: ContentTypeDefinition = {
  name: 'category',
  kind: 'collection',
  label: { singular: 'קטגוריית בלוג', plural: 'קטגוריות בלוג' },
  description: 'נושאים מרכזיים שמאגדים כתבות. לכל קטגוריה שפורסמה יש עמוד עם הכתבות שלה.',
  icon: 'document',
  route: { pattern: '/blog/category/[slug]', sitemap: true, priority: 0.4, changeFrequency: 'weekly' },
  seo: { enabled: true, descriptionFrom: 'description', structuredDataType: 'CollectionPage' },
  admin: {
    group: 'structure', searchFields: ['title', 'description'], listFields: ['title', 'status'],
    createLabel: 'קטגוריה חדשה', emptyState: { title: 'אין קטגוריות', body: 'צור קטגוריות רק לנושאים שחוזרים בכמה כתבות.' },
  },
  fields: [
    { kind: 'textarea', name: 'description', label: 'תיאור הקטגוריה', rows: 2, maxLength: 300,
      help: 'מסביר בקצרה אילו כתבות שייכות לכאן. אפשר להשאיר ריק.' },
  ],
};
