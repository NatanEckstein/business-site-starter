import { headers } from 'next/headers';
import { isPreviewing } from '@core/content/render';
import { Header } from '@site/sections/Header';
import { Footer } from '@site/sections/Footer';
import { PreviewBanner } from '@site/components/PreviewBanner';
import { WhatsAppFloating } from '@site/components/WhatsAppFloating';
import { ThemeToggle } from '@site/components/ThemeToggle';
import { FloatingControls, accessibilitySide } from '@site/components/FloatingControls';
import { AccessibilityBoot } from '@core/a11y/AccessibilityBoot';
import { AccessibilityButton, AccessibilityPanel, AccessibilityShortcut } from '@core/a11y/AccessibilityToolbar';
import '@core/a11y/a11y.css';
import { theme } from '@site/theme/tokens';
import { getSiteSettings } from '@core/content/settings';
import { organizationJsonLd, websiteJsonLd } from '@core/seo/jsonld';
import { whatsappHref } from '@core/util/phone';
import { JsonLd } from '@core/seo/JsonLd';

/**
 * Public site shell: skip link, header, main landmark, footer, and the
 * site-wide structured data.
 *
 * The accessibility toolbar (Settings → נגישות, on by default) is three pieces
 * placed where each belongs: the pre-paint script first in the body, the
 * shortcut right after the skip link, the button in the floating dock, and
 * the panel last (`@core/a11y`, docs/ACCESSIBILITY.md). Every floating control
 * goes through `FloatingControls`, which keeps them from covering each other.
 */
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const nonce = requestHeaders.get('x-nonce') ?? undefined;
  // The banner says drafts are showing, so it follows the same rule as the
  // drafts themselves: draft mode and a live admin session.
  const preview = await isPreviewing();
  const [organization, website, settings] = await Promise.all([
    organizationJsonLd(),
    websiteJsonLd(),
    getSiteSettings(),
  ]);

  const whatsapp = whatsappHref(
    settings.contact?.whatsapp,
    settings.contact?.whatsappMessage,
    settings.contact?.countryCode,
  );
  const toolbar = settings.accessibility?.toolbar !== false;
  const direction = settings.locale?.direction === 'ltr' ? 'ltr' : 'rtl';
  const toolbarSide = accessibilitySide(settings.accessibility?.toolbarPosition, direction);
  const accessibilityButton = toolbar ? <AccessibilityButton /> : null;

  return (
    <>
      {toolbar ? <AccessibilityBoot nonce={nonce} /> : null}
      {preview ? <PreviewBanner path={requestHeaders.get('x-pathname') ?? '/'} /> : null}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-3 focus:rounded focus:bg-brand-600 focus:px-4 focus:py-2 focus:text-white"
      >
        דילוג לתוכן הראשי
      </a>
      {toolbar ? <AccessibilityShortcut /> : null}
      <Header />
      <main id="main" className="flex-1">{children}</main>
      <Footer />
      <JsonLd id="ld-site" data={[organization, website]} nonce={nonce} />
      <FloatingControls
        start={(
          <>
            {settings.contact?.showFloatingWhatsapp && whatsapp ? <WhatsAppFloating href={whatsapp} /> : null}
            {toolbarSide === 'start' ? accessibilityButton : null}
          </>
        )}
        end={(
          <>
            {theme.dark ? <ThemeToggle /> : null}
            {toolbarSide === 'end' ? accessibilityButton : null}
          </>
        )}
      />
      {toolbar ? <AccessibilityPanel side={toolbarSide} statementHref="/accessibility" /> : null}
    </>
  );
}

