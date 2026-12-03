import type { ContentTypeDefinition } from '@core/content/types';

/**
 * THE ADMIN NAVIGATION — one definition for the desktop sidebar
 * (`AdminShell`) and the phone menu (`/admin/menu`), so the two cannot drift
 * apart. Content types appear in the order `src/site/content-types` lists them.
 */
export interface AdminNavLinkItem {
  href: string;
  label: string;
  icon: string;
  /** Match the path exactly rather than as a prefix. */
  exact?: boolean;
  /** Show the system-health counter beside this link. */
  health?: boolean;
}

export interface AdminNavSection {
  label: string;
  links: AdminNavLinkItem[];
  /** Always open, never collapsible. */
  fixed?: boolean;
}

export function adminNavigation(types: readonly Pick<ContentTypeDefinition, 'name' | 'label' | 'icon' | 'admin'>[]): AdminNavSection[] {
  return [
    {
      label: 'סקירה',
      fixed: true,
      links: [
        { href: '/admin', label: 'לוח בקרה', icon: 'chart', exact: true },
        { href: '/admin/inbox', label: 'פניות', icon: 'inbox' },
      ],
    },
    {
      label: 'ניהול תוכן',
      links: [
        ...types.filter((type) => !type.admin?.hidden)
          .map((type) => ({ href: `/admin/content/${type.name}`, label: type.label.plural, icon: type.icon ?? 'document' })),
        { href: '/admin/media', label: 'מדיה', icon: 'image' },
      ],
    },
    {
      label: 'קידום בגוגל',
      links: [{ href: '/admin/seo', label: 'קידום והפניות', icon: 'search' }],
    },
    {
      label: 'הגדרות',
      links: [
        { href: '/admin/setup', label: 'הגדרה ראשונית', icon: 'check' },
        { href: '/admin/settings', label: 'הגדרות האתר', icon: 'settings' },
        { href: '/admin/export', label: 'ייצוא נתונים', icon: 'download' },
        { href: '/admin/system', label: 'מצב המערכת', icon: 'shield', health: true },
      ],
    },
  ];
}
