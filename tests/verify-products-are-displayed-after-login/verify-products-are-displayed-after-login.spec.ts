import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/saucedemo/login.page.js';
import { VerifyProductsAreDisplayedAfterLoginPage } from '../../src/pom/pages/saucedemo/verify-products-are-displayed-after-login.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Verify Products Are Displayed After Login ', () => {
  test('Verify Products Are Displayed After Login @saucedemo', async ({ page, testBaseUrl }) => {
    const loginPage = new LoginPage(page);
    await loginPage.open(testBaseUrl);
    await loginPage.login(testCredentials.username, testCredentials.password);
    await loginPage.waitForDashboard();

    const verifyProductsAreDisplayedAfterLoginPage = new VerifyProductsAreDisplayedAfterLoginPage(
      page,
    );
    await verifyProductsAreDisplayedAfterLoginPage.verifyProductsAreDisplayedAfterLogin(
      testCredentials.username,
      testCredentials.password,
    );
  });
});
