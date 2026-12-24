import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/saucedemo/login.page.js';
import { VerifyProductDetailsFunctionalityPage } from '../../src/pom/pages/saucedemo/verify-product-details-functionality.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Verify Product Details Functionality', () => {
  test('Verify Product Details Functionality @saucedemo', async ({ page, testBaseUrl }) => {
    const loginPage = new LoginPage(page);
    await loginPage.open(testBaseUrl);
    await loginPage.login(testCredentials.username, testCredentials.password);
    await loginPage.waitForDashboard();

    const verifyProductDetailsFunctionalityPage = new VerifyProductDetailsFunctionalityPage(page);
    await verifyProductDetailsFunctionalityPage.verifyProductDetailsFunctionality(
      testCredentials.username,
      testCredentials.password,
    );
  });
});
