import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { getSiteSettings } from '@core/content/settings';
import { buildMetadata } from '@core/seo/metadata';
import { ThemeStyle } from '@site/theme/ThemeStyle';
import '@/styles/globals.css';

/**
 * Root layout. Sets the document language and direction from Site Settings —
 * Hebrew RTL by default — and injects the design tokens before first paint so
 * nothing flashes in the wrong colours.
 */

export async function generateMetadata(): Promise<Metadata> {
  return buildMetadata({ path: '/' });
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#ffffff',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const settings = await getSiteSettings();
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const direction = settings.locale?.direction === 'ltr' ? 'ltr' : 'rtl';

  return (
    <html lang={settings.locale?.language?.split('-')[0] || 'he'} dir={direction} suppressHydrationWarning>
      <head>
        <ThemeStyle
          brandColor={settings.branding?.brandColor}
          nonce={nonce}
        />
        {settings.seo?.googleVerification ? (
          <meta name="google-site-verification" content={settings.seo.googleVerification} />
        ) : null}
      </head>
      <body className="flex min-h-dvh flex-col">{children}</body>
    </html>
  );
}
