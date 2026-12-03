'use client';

import { useEffect, useState } from 'react';

type Theme = 'auto' | 'light' | 'dark';
const ORDER: Theme[] = ['auto', 'light', 'dark'];
const ICONS: Record<Theme, string> = { auto: '◐', light: '☀', dark: '☾' };
const LABELS: Record<Theme, string> = {
  auto: 'ערכת הצבעים מתאימה את עצמה למכשיר',
  light: 'ערכת צבעים בהירה',
  dark: 'ערכת צבעים כהה',
};

function apply(theme: Theme) {
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('site-theme', theme);
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('auto');
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const saved = localStorage.getItem('site-theme');
      const next = saved === 'light' || saved === 'dark' ? saved : 'auto';
      setTheme(next);
      apply(next);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function cycle() {
    const next = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length]!;
    setTheme(next);
    apply(next);
  }

  // Its corner is set by `FloatingControls`.
  return (
    <button type="button" onClick={cycle} aria-label={`${LABELS[theme]}; לחץ להחלפה`} title={LABELS[theme]}
      data-theme-toggle={JSON.stringify({ order: ORDER, icons: ICONS, labels: LABELS, hint: 'לחץ להחלפה' })}
      className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-lg text-ink shadow-md hover:bg-surface-alt">
      {ICONS[theme]}
    </button>
  );
}
