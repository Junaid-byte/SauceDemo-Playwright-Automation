import { test } from '../../src/fixtures/components.fixture.js';
import { LoginWithInvalidCredentialsPage } from '../../src/pom/pages/saucedemo/login-with-invalid-credentials.page.js';

const testCredentials = {
  username: 'test_user',
  password: 'abc123',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Login with Invalid Credentials', () => {
  test('Login with Invalid Credentials @saucedemo @unauthenticated', async ({ page }) => {
    const loginWithInvalidCredentialsPage = new LoginWithInvalidCredentialsPage(page);
    await loginWithInvalidCredentialsPage.loginWithInvalidCredentials(
      testCredentials.username,
      testCredentials.password,
    );
  });
});
