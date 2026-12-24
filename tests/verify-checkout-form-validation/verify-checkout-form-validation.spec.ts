import { test } from '../../src/fixtures/components.fixture.js';
import { VerifyCheckoutFormValidationPage } from '../../src/pom/pages/saucedemo/verify-checkout-form-validation.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Verify Checkout Form Validation', () => {
  test('Verify Checkout Form Validation @saucedemo @unauthenticated', async ({ page }) => {
    const verifyCheckoutFormValidationPage = new VerifyCheckoutFormValidationPage(page);
    await verifyCheckoutFormValidationPage.verifyCheckoutFormValidation(
      testCredentials.username,
      testCredentials.password,
      'Kerry',
      'Adam',
    );
  });
});
