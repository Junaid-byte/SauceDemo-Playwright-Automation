import { pathToFileURL } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import { authStateDir, authStatePath, pageObjectPath, toRepoRelative } from './paths';
import { ensureDir, exists } from './file-utils';

export interface EnsureAuthSessionParams {
  environment: string;
  userProfile: string;
  username: string;
  password: string;
  // The environment's base URL, so the headless login targets the same app the recording will.
  // Optional: LoginPage falls back to BASE_URL and then its own default when this is absent.
  baseUrl?: string;
  /** Site name from src/pom/sites.json, to log in through its own LoginPage. */
  site?: string;
}

/** What every site's LoginPage provides, here and to the specs generated for that site. */
interface SiteLoginPage {
  open(baseUrl?: string): Promise<void>;
  login(username: string, password: string): Promise<void>;
  waitForDashboard(timeout?: number): Promise<void>;
}

async function createLoginPage(page: Page, site: string | undefined): Promise<SiteLoginPage> {
  const filePath = pageObjectPath('LoginPage', site);
  if (!(await exists(filePath))) {
    throw new Error(
      `The "${site}" site has no login page object. Add ${toRepoRelative(filePath)} with a ` +
        'LoginPage that has open(), login() and waitForDashboard(), or record with --unauthenticated.',
    );
  }
  const { LoginPage } = (await import(pathToFileURL(filePath).href)) as {
    LoginPage: new (page: Page) => SiteLoginPage;
  };
  return new LoginPage(page);
}

// Codegen opens an interactive browser for a human to record a flow — logging in during that
// recording is exactly how credentials end up baked into a generated spec as string literals
// (see tests/login/login.spec.ts). Logging in headlessly beforehand and handing codegen the
// resulting storageState (via --load-storage in recorder.ts) means recordings start already
// authenticated, so login is never part of what gets recorded.
//
// Reuses the existing LoginPage POM rather than a generic form-filler, since that page object is
// this project's actual login implementation. Logs in afresh, in an empty browser, on every call and
// overwrites the file: a storageState holds the app's localStorage as well as the login, so reusing
// one would carry whatever an earlier recording left behind (a filled cart) into the next.
export async function ensureAuthSession(params: EnsureAuthSessionParams): Promise<string> {
  const storagePath = authStatePath(params.environment, params.userProfile);
  await ensureDir(authStateDir());
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const loginPage = await createLoginPage(page, params.site);
    await loginPage.open(params.baseUrl);
    await loginPage.login(params.username, params.password);
    // login() only clicks submit — nothing waits for the app to actually finish authenticating,
    // so capturing storageState immediately after can save an empty, unauthenticated session.
    // waitForDashboard() is this POM's own signal that login succeeded (the post-login
    // app-dashboard element, owned by LoginComponent).
    try {
      await loginPage.waitForDashboard();
    } catch {
      throw new Error(
        `Login did not complete for user profile "${params.userProfile}" — the post-login ` +
          'dashboard never appeared. Check that the credentials in local.config.json are correct.',
      );
    }
    await context.storageState({ path: storagePath });
  } finally {
    await browser.close();
  }
  return storagePath;
}
