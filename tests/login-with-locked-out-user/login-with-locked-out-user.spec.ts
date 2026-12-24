import { test } from '../../src/fixtures/components.fixture.js';
import { LoginWithLockedOutUserPage } from '../../src/pom/pages/saucedemo/login-with-locked-out-user.page.js';

const testCredentials = {
  username: 'locked_out_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Login with locked-out User', () => {
  test('Login with locked-out User @saucedemo @unauthenticated', async ({ page }) => {
    const loginWithLockedOutUserPage = new LoginWithLockedOutUserPage(page);
    await loginWithLockedOutUserPage.loginWithLockedOutUser(
      testCredentials.username,
      testCredentials.password,
    );
  });
});
