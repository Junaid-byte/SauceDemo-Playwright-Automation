import type { Page } from '@playwright/test';
import { LoginWithInvalidCredentialsComponent } from '../../components/saucedemo/login-with-invalid-credentials.component.js';

export class LoginWithInvalidCredentialsPage {
  private readonly loginWithInvalidCredentialsComponent: LoginWithInvalidCredentialsComponent;

  constructor(page: Page) {
    this.loginWithInvalidCredentialsComponent = new LoginWithInvalidCredentialsComponent(page);
  }

  /**
   * Runs the recorded "Login with Invalid Credentials" workflow end to end against
   * LoginWithInvalidCredentialsComponent.
   */
  async loginWithInvalidCredentials(
    dataTestUsername: string,
    dataTestPassword: string,
  ): Promise<void> {
    await this.loginWithInvalidCredentialsComponent.open();
    await this.loginWithInvalidCredentialsComponent.assertSwagLabsElementSection();
    await this.loginWithInvalidCredentialsComponent.dataTestUsername(dataTestUsername);
    await this.loginWithInvalidCredentialsComponent.assertDataTestPasswordElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestPassword(dataTestPassword);
    await this.loginWithInvalidCredentialsComponent.assertDataTestLoginButtonElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestLoginButton();
    await this.loginWithInvalidCredentialsComponent.assertFirstPathElementSection();
  }
}
