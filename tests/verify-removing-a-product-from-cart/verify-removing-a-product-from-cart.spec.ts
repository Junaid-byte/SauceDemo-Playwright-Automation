import { test } from '../../src/fixtures/components.fixture.js';
import { VerifyRemovingAProductFromCartPage } from '../../src/pom/pages/saucedemo/verify-removing-aproduct-from-cart.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Verify Removing A Product From Cart', () => {
  test('Verify Removing A Product From Cart @saucedemo @unauthenticated', async ({ page }) => {
    const verifyRemovingAproductFromCartPage = new VerifyRemovingAProductFromCartPage(page);
    await verifyRemovingAproductFromCartPage.verifyRemovingAProductFromCart(
      testCredentials.username,
      testCredentials.password,
    );
  });
});
