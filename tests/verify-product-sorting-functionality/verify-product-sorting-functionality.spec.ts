import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/saucedemo/login.page.js';
import { VerifyProductSortingFunctionalityPage } from '../../src/pom/pages/saucedemo/verify-product-sorting-functionality.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Verify Product Sorting Functionality', () => {
  test('Verify Product Sorting Functionality @saucedemo', async ({ page, testBaseUrl }) => {
    const loginPage = new LoginPage(page);
    await loginPage.open(testBaseUrl);
    await loginPage.login(testCredentials.username, testCredentials.password);
    await loginPage.waitForDashboard();

    const verifyProductSortingFunctionalityPage = new VerifyProductSortingFunctionalityPage(page);
    await verifyProductSortingFunctionalityPage.verifyProductSortingFunctionality(
      testCredentials.username,
      testCredentials.password,
      'za',
      'lohi',
      'hilo',
    );
  });
});
