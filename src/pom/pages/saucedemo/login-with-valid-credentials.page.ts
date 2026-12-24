import type { Page } from '@playwright/test';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';
import { LoginWithValidCredentialsComponent } from '../../components/saucedemo/login-with-valid-credentials.component.js';

export class LoginWithValidCredentialsPage {
  private readonly loginWithValidCredentialsComponent: LoginWithValidCredentialsComponent;
  private readonly inventoryComponent: InventoryComponent;

  constructor(page: Page) {
    this.loginWithValidCredentialsComponent = new LoginWithValidCredentialsComponent(page);
    this.inventoryComponent = new InventoryComponent(page);
  }

  /**
   * Runs the recorded "Login with Valid Credentials" workflow end to end against
   * LoginWithValidCredentialsComponent and InventoryComponent.
   */
  async loginWithValidCredentials(
    dataTestUsername: string,
    dataTestPassword: string,
  ): Promise<void> {
    await this.loginWithValidCredentialsComponent.open();
    await this.loginWithValidCredentialsComponent.assertSwagLabsElementSection();
    await this.loginWithValidCredentialsComponent.dataTestUsername(dataTestUsername);
    await this.loginWithValidCredentialsComponent.assertDataTestPasswordElementVisible();
    await this.loginWithValidCredentialsComponent.dataTestPassword(dataTestPassword);
    await this.loginWithValidCredentialsComponent.assertDataTestLoginButtonElementVisible();
    await this.loginWithValidCredentialsComponent.dataTestLoginButton();
    await this.inventoryComponent.assertSwagLabsElementSection();
  }
}
