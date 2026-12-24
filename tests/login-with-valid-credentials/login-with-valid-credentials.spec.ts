import { test } from '../../src/fixtures/components.fixture.js';
import { LoginWithValidCredentialsPage } from '../../src/pom/pages/saucedemo/login-with-valid-credentials.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Login with Valid Credentials', () => {
  test('Login with Valid Credentials @saucedemo @unauthenticated', async ({ page }) => {
    const loginWithValidCredentialsPage = new LoginWithValidCredentialsPage(page);
    await loginWithValidCredentialsPage.loginWithValidCredentials(
      testCredentials.username,
      testCredentials.password,
    );
  });
});
