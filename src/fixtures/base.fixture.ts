import { test as base } from '@playwright/test';
import {
  readOptionalLocalConfig,
  resolveUserProfile,
  type LocalConfig,
} from '../core/local-config.js';
import { siteByName, siteEnv } from '../core/sites.js';
import type { TestCredentials } from '../core/types.js';
import { healerEnabled } from '../healer/config.js';
import { startHealerSession } from '../healer/runtime.js';

// Runtime counterparts to what the Record & Play CLI resolves at generation time. They sit at the
// head of the fixture chain (base -> pages -> components) so every generated spec can reach them
// through its existing import of the components fixture.
export type RuntimeFixtures = {
  /**
   * The website a spec runs against: a name from src/pom/sites.json, or '' for the default site.
   * Generated specs for another site set it with `test.use({ site: 'eventhub' })`.
   */
  site: string;
  testBaseUrl: string;
  testCredentials: TestCredentials;
};

// One read per worker process, shared by every test in it. A module-level promise gives that
// without converting the downstream `test.extend<Pages>` calls to worker-scoped fixtures — which
// matters because converter.ts splices generated entries into those type parameters by hand.
let localConfigPromise: Promise<LocalConfig | undefined> | undefined;
function localConfigOnce(): Promise<LocalConfig | undefined> {
  localConfigPromise ??= readOptionalLocalConfig();
  return localConfigPromise;
}

async function configuredBaseUrl(): Promise<string | undefined> {
  const config = await localConfigOnce();
  if (!config) return undefined;
  const environment = process.env.QA_ENV?.trim() || config.defaults.env;
  return config.environments?.[environment]?.baseUrl;
}

// Self-healing locators (src/healer/): an automatic fixture, so every spec on this chain gets it
// without importing anything. It does nothing with QA_LOCATOR_HEALER=off. Not part of
// RuntimeFixtures: no test asks for it by name.
type HealerFixtures = { locatorHealer: void };

export const test = base.extend<RuntimeFixtures & HealerFixtures>({
  locatorHealer: [
    async ({ page, actionTimeout }, use, testInfo) => {
      if (!healerEnabled()) {
        await use();
        return;
      }
      const finish = await startHealerSession(page, testInfo, { actionTimeout });
      try {
        await use();
      } finally {
        await finish();
      }
    },
    { auto: true },
  ],

  site: ['', { option: true }],

  // Another site takes its URL from src/pom/sites.json (or QA_<SITE>_BASE_URL), never from BASE_URL.
  // Resolution order for the default site mirrors src/cli/flow.ts exactly (BASE_URL -> local.config.json -> fallback),
  // so a spec run with `npx playwright test` targets the same environment the recorder used.
  // local.config.json is gitignored, so on CI the middle step is simply absent and the built-in
  // `baseURL` fixture (playwright.config.ts `use.baseURL`) is what remains.
  testBaseUrl: async ({ baseURL, site }, use) => {
    if (site) {
      await use(siteEnv(site, 'BASE_URL') ?? (await siteByName(site)).baseUrl);
      return;
    }
    const resolved = process.env.BASE_URL?.trim() || (await configuredBaseUrl()) || baseURL;
    if (!resolved) {
      throw new Error(
        'No base URL available for the testBaseUrl fixture. Set BASE_URL, add ' +
          'environments.<env>.baseUrl to local.config.json, or set use.baseURL in ' +
          'playwright.config.ts.',
      );
    }
    await use(resolved);
  },

  // Generated specs that need credentials — a mandatory login block, or a recorded field the
  // converter recognized as a username/password — destructure this fixture directly rather than
  // carrying a local constant, so a real credential never lands in tests/. Playwright only
  // instantiates fixtures a test actually asks for, so the error below never fires for tests that
  // don't need it.
  testCredentials: async ({ site }, use) => {
    const username = site ? siteEnv(site, 'USER') : process.env.QA_USER?.trim();
    const password = site ? siteEnv(site, 'PASSWORD') : process.env.QA_PASSWORD?.trim();
    if (username && password) {
      await use({ username, password });
      return;
    }

    const config = await localConfigOnce();
    if (!config) {
      throw new Error(
        'The testCredentials fixture could not resolve any credentials. Set QA_USER and ' +
          'QA_PASSWORD, or copy local.config.example.json to local.config.json and fill it in.',
      );
    }

    // resolveUserProfile validates the profile and never logs the password.
    const profile = resolveUserProfile(
      config,
      site ? (await siteByName(site)).user : process.env.QA_USER_PROFILE?.trim(),
    );
    await use({ username: profile.username, password: profile.password });
  },
});

export { expect } from '@playwright/test';
