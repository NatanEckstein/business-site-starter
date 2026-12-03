import { defineContent } from '@core/content/sync/declare';
import { STATEMENT_BODY, STATEMENT_LEAD, STATEMENT_TITLE } from '@site/accessibility-statement';
import { PRIVACY_BODY, TERMS_BODY } from './legal-texts';

/**
 * THIS SITE'S CONTENT, IN CODE.
 *
 * The pages, single pages, settings and menus the site is built with. Change
 * them here and load them with `npm run content` (locally) or the Content
 * workflow (GitHub Actions) — at the first deployment, while the site is
 * built, and after hand-over. What the owner changed in the admin is
 * protected: an entry or a settings group they saved is not overwritten
 * unless you ask for it explicitly. docs/CONTENT-FROM-CODE.md explains how.
 *
 *   entries   by content type: a list for a collection (each with its slug),
 *             an object for a single page (`home`, `contact`). A type listed
 *             here is managed by code; a type not listed is never touched.
 *   settings  by settings group (`business`, `contact`, `navigation`, `seo`, …):
 *             only the fields given are managed.
 *   ref(type, slug)        a link to another entry
 *   mediaFile(path, {…})   a file in ./media, uploaded to the media library once
 *
 * What is here now is the template's starting content: the legal pages, the
 * home and contact pages, and the menus. Replace it with the business's real
 * content. Never invent facts: no made-up testimonials, figures or clients.
 */
export const siteContent = defineContent({
  settings: {
    navigation: {
      header: [
        { label: 'שירותים', href: '/services' },
        { label: 'בלוג', href: '/blog' },
        { label: 'יצירת קשר', href: '/contact' },
      ],
      // The legal documents are linked from the footer's bottom strip as soon
      // as each one is published (privacy and terms start as drafts).
      footer: [],
      ctaLabel: 'יצירת קשר',
      ctaHref: '/contact',
    },
  },
  entries: {
    page: [
      // Published: its text claims nothing it has not checked.
      {
        slug: 'accessibility', title: STATEMENT_TITLE,
        data: { lead: STATEMENT_LEAD, body: STATEMENT_BODY, image: null, showContactCta: false },
        seo: { description: STATEMENT_LEAD },
      },
      {
        slug: 'privacy', title: 'מדיניות פרטיות', status: 'draft',
        data: { lead: 'איזה מידע נאסף באתר, למה, וכמה זמן הוא נשמר.', body: PRIVACY_BODY, image: null, showContactCta: false },
      },
      {
        slug: 'terms', title: 'תנאי שימוש', status: 'draft',
        data: { lead: 'הכללים לשימוש באתר ובמידע שבו.', body: TERMS_BODY, image: null, showContactCta: false },
      },
    ],
    // The home page waits as a draft: publishing it is the owner's first decision.
    home: {
      title: 'דף הבית', status: 'draft',
      data: {
        heroTitle: 'כותרת ראשית לדף הבית',
        heroLead: 'שורה או שתיים שמסבירות מה העסק עושה, למי, ומה קורה אחרי שיוצרים קשר.',
        primaryCta: { label: 'יצירת קשר', href: '/contact' },
        showServices: true,
      },
    },
    contact: {
      title: 'עמוד יצירת קשר',
      data: {
        heading: 'דברו איתנו',
        lead: 'השאירו פרטים ונחזור אליכם. אפשר גם להתקשר או לשלוח וואטסאפ.',
      },
    },
  },
});

/**
 * The template's example site, on top of `siteContent`: loaded only with
 * `--demo` (local setup, the browser tests' database, a demonstration site),
 * never by `npm run content` unless asked for.
 */
export { demoContent } from './demo';
