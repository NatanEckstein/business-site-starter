import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { env } from '@core/env';
import { AccessibilityBoot } from '@core/a11y/AccessibilityBoot';
import { AccessibilityButton, AccessibilityPanel } from '@core/a11y/AccessibilityToolbar';
import '@core/a11y/a11y.css';
import { buildMetadata } from '@core/seo/metadata';
import { RotatingFixture } from './RotatingFixture';

/**
 * SCRIPT-DRIVEN MOTION, FOR THE BROWSER SUITE.
 *
 * The accessibility toolbar and a component that rotates by itself, with no
 * site layout around them, so the check does not depend on the example site
 * (`tests/e2e/motion.spec.ts`). It belongs to the core, not to the site: it
 * exists only when `QA_FIXTURES=on` outside production, answers 404
 * otherwise, and is never in the sitemap.
 */
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return buildMetadata({ path: '/qa/motion', title: 'בדיקת תנועה', noindex: true });
}

export default async function MotionQaPage() {
  if (!env.qaFixtures) notFound();
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  return (
    <>
      <AccessibilityBoot nonce={nonce} />
      <main id="main" className="mx-auto w-full max-w-3xl px-5 py-14 sm:px-8">
        <h1 className="text-3xl">בדיקת תנועה בסקריפט</h1>
        <div className="mt-6">
          <AccessibilityButton />
        </div>
        <div className="mt-8">
          <RotatingFixture />
        </div>
      </main>
      <AccessibilityPanel />
    </>
  );
}
