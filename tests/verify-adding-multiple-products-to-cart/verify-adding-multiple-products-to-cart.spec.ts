import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/saucedemo/login.page.js';
import { VerifyAddingMultipleProductsToCartPage } from '../../src/pom/pages/saucedemo/verify-adding-multiple-products-to-cart.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Verify Adding Multiple Products To Cart', () => {
  test('Verify Adding Multiple Products To Cart @saucedemo', async ({ page, testBaseUrl }) => {
    const loginPage = new LoginPage(page);
    await loginPage.open(testBaseUrl);
    await loginPage.login(testCredentials.username, testCredentials.password);
    await loginPage.waitForDashboard();

    const verifyAddingMultipleProductsToCartPage = new VerifyAddingMultipleProductsToCartPage(page);
    await verifyAddingMultipleProductsToCartPage.verifyAddingMultipleProductsToCart(
      testCredentials.username,
      testCredentials.password,
    );
  });
});
