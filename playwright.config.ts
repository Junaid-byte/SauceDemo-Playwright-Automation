import { defineConfig, devices } from '@playwright/test';
import 'dotenv/config';

const BASE_URL = process.env.BASE_URL ?? 'https://playwright.dev';

// Set on each project, never at the top level: Playwright prints every error location relative to
// the top-level testDir, so './tests' there turns a failure in a page object or component into
// `..\src\pom\...`, which the VS Code terminal cannot open. With none set, locations are relative to
// this file's folder (`src\pom\...`, `tests\...`) and stay clickable.
const TEST_DIR = './tests';

export default defineConfig({
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  // clickable-paths goes first: it fixes the file paths in errors before the others print them.
  // flaky-tracker appends each attempt's result to .automation/flaky/history.jsonl for
  // `npm run flaky` (local, nothing per test, off with QA_FLAKY_TRACKING=off); it sits before
  // locator-healer so it hashes the code that ran, not the code a repair rewrites at the end.
  // locator-healer collects the self-healing events workers attach and writes the healing report
  // (and, locally, verified POM repairs) once the run has ended; silent when nothing was healed.
  reporter: [
    ['./src/reporters/clickable-paths.reporter.ts'],
    ['./src/reporters/flaky-tracker.reporter.ts'],
    ['./src/reporters/locator-healer.reporter.ts'],
    ['html', { open: 'never' }],
    ['list'],
  ],
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'on-first-retry',
  },
  projects: [
    // In-process tests for the record -> convert pipeline (src/core/): no browser, no baseURL, no
    // network. They run in every project list rather than behind a separate runner so `npm test`
    // and CI cover the generator that writes the specs, not only the specs it wrote. The browser
    // projects ignore them; without that they would each run three more times, once per engine.
    { name: 'unit', testDir: `${TEST_DIR}/unit` },
    // Browser scenarios for the self-healing locator engine (src/healer/), on local HTML only — no
    // network, no application. Once, in Chromium; the browser projects below ignore them.
    { name: 'healer', testDir: `${TEST_DIR}/healer`, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'chromium',
      testDir: TEST_DIR,
      testIgnore: ['**/unit/**', '**/healer/**'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      testDir: TEST_DIR,
      testIgnore: ['**/unit/**', '**/healer/**'],
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      testDir: TEST_DIR,
      testIgnore: ['**/unit/**', '**/healer/**'],
      use: { ...devices['Desktop Safari'] },
    },
  ],
});
