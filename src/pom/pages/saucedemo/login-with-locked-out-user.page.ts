import type { Page } from '@playwright/test';
import { LoginWithLockedOutUserComponent } from '../../components/saucedemo/login-with-locked-out-user.component.js';

export class LoginWithLockedOutUserPage {
  private readonly loginWithLockedOutUserComponent: LoginWithLockedOutUserComponent;

  constructor(page: Page) {
    this.loginWithLockedOutUserComponent = new LoginWithLockedOutUserComponent(page);
  }

  /**
   * Runs the recorded "Login with locked-out User" workflow end to end against
   * LoginWithLockedOutUserComponent.
   */
  async loginWithLockedOutUser(dataTestUsername: string, dataTestPassword: string): Promise<void> {
    await this.loginWithLockedOutUserComponent.open();
    await this.loginWithLockedOutUserComponent.assertSwagLabsElementSection();
    await this.loginWithLockedOutUserComponent.dataTestUsername(dataTestUsername);
    await this.loginWithLockedOutUserComponent.assertDataTestPasswordElementVisible();
    await this.loginWithLockedOutUserComponent.dataTestPassword(dataTestPassword);
    await this.loginWithLockedOutUserComponent.assertDataTestLoginButtonElementVisible();
    await this.loginWithLockedOutUserComponent.dataTestLoginButton();
    await this.loginWithLockedOutUserComponent.assertDivElementSection();
  }
}
