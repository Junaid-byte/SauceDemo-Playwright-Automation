import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/saucedemo/login.page.js';
import { VerifySuccessfulLogoutPage } from '../../src/pom/pages/saucedemo/verify-successful-logout.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Verify Successful Logout', () => {
  test('Verify Successful Logout @saucedemo', async ({ page, testBaseUrl }) => {
    const loginPage = new LoginPage(page);
    await loginPage.open(testBaseUrl);
    await loginPage.login(testCredentials.username, testCredentials.password);
    await loginPage.waitForDashboard();

    const verifySuccessfulLogoutPage = new VerifySuccessfulLogoutPage(page);
    await verifySuccessfulLogoutPage.verifySuccessfulLogout(
      testCredentials.username,
      testCredentials.password,
    );
  });
});
