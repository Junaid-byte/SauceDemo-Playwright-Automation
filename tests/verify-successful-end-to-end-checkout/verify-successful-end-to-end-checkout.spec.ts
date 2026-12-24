import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/saucedemo/login.page.js';
import { VerifySuccessfulEndToEndCheckoutPage } from '../../src/pom/pages/saucedemo/verify-successful-end-to-end-checkout.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Verify Successful End-to-End Checkout', () => {
  test('Verify Successful End-to-End Checkout @saucedemo', async ({ page, testBaseUrl }) => {
    const loginPage = new LoginPage(page);
    await loginPage.open(testBaseUrl);
    await loginPage.login(testCredentials.username, testCredentials.password);
    await loginPage.waitForDashboard();

    const verifySuccessfulEndToEndCheckoutPage = new VerifySuccessfulEndToEndCheckoutPage(page);
    await verifySuccessfulEndToEndCheckoutPage.verifySuccessfulEndToEndCheckout(
      testCredentials.username,
      testCredentials.password,
      'Tommy',
      'Adams',
      '90002',
    );
  });
});
