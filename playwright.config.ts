import { defineConfig, devices } from '@playwright/test';

/**
 * Set PLAYWRIGHT_EXECUTABLE_PATH when the environment already ships a browser
 * (a CI image, a container) so the suite does not download one of its own.
 */
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Every run writes the accessibility report (a11y-report/report.md and
  // report.json; in CI also the job summary). In CI the HTML report is kept as
  // well, with every test's attachments, and failures become annotations.
  reporter: [
    ...(process.env.CI ? [['list'], ['html', { open: 'never' }], ['github']] as const : [['list']] as const),
    ['./tests/e2e/reporters/accessibility-report.ts', { outputDir: 'a11y-report' }],
  ],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000', trace: 'on-first-retry' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], launchOptions: { executablePath } } },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: 'npm run build && npm run start', url: 'http://127.0.0.1:3000', reuseExistingServer: !process.env.CI, timeout: 180_000 },
});
