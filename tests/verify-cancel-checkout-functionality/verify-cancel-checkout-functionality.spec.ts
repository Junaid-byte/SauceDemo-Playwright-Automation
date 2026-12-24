import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/saucedemo/login.page.js';
import { VerifyCancelCheckoutFunctionalityPage } from '../../src/pom/pages/saucedemo/verify-cancel-checkout-functionality.page.js';

const testCredentials = {
  username: 'visual_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Verify Cancel Checkout Functionality', () => {
  test('Verify Cancel Checkout Functionality @saucedemo', async ({ page, testBaseUrl }) => {
    const loginPage = new LoginPage(page);
    await loginPage.open(testBaseUrl);
    await loginPage.login(testCredentials.username, testCredentials.password);
    await loginPage.waitForDashboard();

    const verifyCancelCheckoutFunctionalityPage = new VerifyCancelCheckoutFunctionalityPage(page);
    await verifyCancelCheckoutFunctionalityPage.verifyCancelCheckoutFunctionality(
      testCredentials.username,
      testCredentials.password,
    );
  });
});
