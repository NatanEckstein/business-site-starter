/**
 * A small, deliberately limited icon set.
 *
 * Icons are 1.5px stroke line icons on a 24px grid, so they sit together
 * without looking assembled from three different packs. Add one here when the
 * content genuinely needs it; do not reach for a 2,000-icon library and sprinkle
 * icons on every heading.
 *
 * In RTL, directional icons (`arrow`, `chevron`) are mirrored automatically.
 */
export const ICON_NAMES = [
  'arrow', 'chevron', 'check', 'close', 'phone', 'whatsapp', 'mail', 'map-pin',
  'clock', 'calendar', 'shield', 'spark', 'star', 'quote', 'menu', 'external',
  'plus', 'minus', 'document', 'hammer', 'leaf', 'heart', 'users', 'chart',
  'home', 'sparkles', 'pencil', 'question', 'building', 'palette', 'search',
  'globe', 'image', 'inbox', 'settings', 'download', 'eye', 'share', 'link',
] as const;

export type IconName = (typeof ICON_NAMES)[number];

const PATHS: Record<IconName, string> = {
  arrow: 'M19 12H5m0 0 6-6m-6 6 6 6',
  chevron: 'm15 6-6 6 6 6',
  check: 'm5 13 4 4L19 7',
  close: 'M6 6l12 12M18 6 6 18',
  phone: 'M6.5 3h3l1.5 4-2 1.5a12 12 0 0 0 6.5 6.5L17 13l4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.2 2 2 0 0 1 6.5 3Z',
  whatsapp: 'M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3.5 21l2.2-4.8A8.5 8.5 0 1 1 21 11.5Z',
  mail: 'M3 7.5h18v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5v-11Zm0 0 9 6 9-6',
  'map-pin': 'M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Zm0-8.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13.5V12l3.5 2',
  calendar: 'M4 8h16M7 3v3m10-3v3M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z',
  shield: 'M12 3 5 6v6c0 4.5 3 7.7 7 9 4-1.3 7-4.5 7-9V6l-7-3Z',
  spark: 'M12 3v4m0 10v4M3 12h4m10 0h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18',
  star: 'm12 4 2.4 5 5.6.8-4 3.9 1 5.5-5-2.6-5 2.6 1-5.5-4-3.9 5.6-.8L12 4Z',
  quote: 'M9 7H6.5A2.5 2.5 0 0 0 4 9.5V12h5V7Zm0 0v4c0 3.5-1.7 5.4-4 6m15-10h-2.5A2.5 2.5 0 0 0 15 9.5V12h5V7Zm0 0v4c0 3.5-1.7 5.4-4 6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  external: 'M14 4h6v6m0-6-8 8M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  document: 'M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7l-4-4Zm0 0v4h4M9 13h6M9 17h4',
  hammer: 'm14 7 3-3 4 4-3 3m-4-4-9 9v4h4l9-9m-4-4 4 4',
  leaf: 'M20 4C10 4 4 9 4 16v4m0-4c0-6 6-8 12-8 0 6-4 10-9 10',
  heart: 'M12 20s-7-4.4-7-9.5A4 4 0 0 1 12 8a4 4 0 0 1 7 2.5C19 15.6 12 20 12 20Z',
  users: 'M16 19v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V19M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm10 8v-1.5a3.5 3.5 0 0 0-2.6-3.4M15.5 4.2a3.5 3.5 0 0 1 0 6.6',
  chart: 'M4 20h16M7 16V9m5 7V5m5 11v-4',
  home: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1v-8Z',
  sparkles: 'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Zm6 9 .8 2.2L21 15l-2.2.8L18 18l-.8-2.2L15 15l2.2-.8L18 12Z',
  pencil: 'M4 20h4l10-10-4-4L4 16v4Zm10-14 4 4',
  question: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-2.2-11.2A2.3 2.3 0 0 1 12 8a2.2 2.2 0 0 1 .7 4.3c-.5.2-.7.6-.7 1.1v.6m0 2.5h.01',
  building: 'M5 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M15 10h3a1 1 0 0 1 1 1v10M3 21h18M8.5 8h3m-3 4h3m-3 4h3',
  palette: 'M12 21a9 9 0 1 1 9-9c0 2-1.6 2.6-3 2.6h-1.4a1.8 1.8 0 0 0-1.3 3.1c.4.4.4 1.2-.2 1.6-.9.5-2 .7-3.1.7ZM8 9.5h.01M12 7.5h.01M15.5 9.5h.01',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4.5 4.5',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0 0c2.5-2.2 3.8-5.2 3.8-9S14.5 5.2 12 3C9.5 5.2 8.2 8.2 8.2 12s1.3 6.8 3.8 9ZM3.5 9h17m-17 6h17',
  image: 'M4 6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6Zm2 11 5-5 3 3 2-2 4 4M9.5 10a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4Z',
  inbox: 'M4 13h4l1.5 3h5L16 13h4M4 13V6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v7m-16 0v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5',
  settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm8-3.5a8 8 0 0 0-.2-1.6l2-1.5-2-3.4-2.3 1A8 8 0 0 0 15 5.3L14.6 3H9.4L9 5.3a8 8 0 0 0-2.5 1.2l-2.3-1-2 3.4 2 1.5a8 8 0 0 0 0 3.2l-2 1.5 2 3.4 2.3-1A8 8 0 0 0 9 18.7L9.4 21h5.2l.4-2.3a8 8 0 0 0 2.5-1.2l2.3 1 2-3.4-2-1.5c.1-.5.2-1 .2-1.6Z',
  download: 'M12 4v11m0 0 4-4m-4 4-4-4M4 19h16',
  eye: 'M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Zm9.5 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  share: 'M18 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm-12 6.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM18 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm-2.2-11.7-7.6 3.4m0 2.6 7.6 3.4',
  link: 'M10 14a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 1 0-5.7-5.7L11.5 6.9M14 10a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 1 0 5.7 5.7l1.3-1.3',
};

const MIRRORED = new Set<IconName>(['arrow', 'chevron', 'external']);

export interface IconProps {
  name: string;
  className?: string;
  /** Pixel size; defaults to the current font size. */
  size?: number;
  /** Supply when the icon carries meaning on its own. */
  title?: string;
}

export function isIconName(value: string): value is IconName {
  return (ICON_NAMES as readonly string[]).includes(value);
}

export function Icon({ name, className, size, title }: IconProps) {
  if (!isIconName(name)) return null;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      width={size ?? '1em'}
      height={size ?? '1em'}
      className={`${MIRRORED.has(name) ? 'rtl:-scale-x-100' : ''} ${className ?? ''}`.trim()}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      <path d={PATHS[name]} />
    </svg>
  );
}
