import type { Page } from '@playwright/test';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';
import { LoginWithInvalidCredentialsComponent } from '../../components/saucedemo/login-with-invalid-credentials.component.js';

export class VerifyProductsAreDisplayedAfterLoginPage {
  private readonly loginWithInvalidCredentialsComponent: LoginWithInvalidCredentialsComponent;
  private readonly inventoryComponent: InventoryComponent;

  constructor(page: Page) {
    this.loginWithInvalidCredentialsComponent = new LoginWithInvalidCredentialsComponent(page);
    this.inventoryComponent = new InventoryComponent(page);
  }

  /**
   * Runs the recorded "Verify Products Are Displayed After Login " workflow end to end against
   * LoginWithInvalidCredentialsComponent and InventoryComponent.
   */
  async verifyProductsAreDisplayedAfterLogin(
    dataTestUsername: string,
    dataTestPassword: string,
  ): Promise<void> {
    await this.loginWithInvalidCredentialsComponent.open();
    await this.loginWithInvalidCredentialsComponent.assertNth4DivElementSection();
    await this.loginWithInvalidCredentialsComponent.dataTestUsername(dataTestUsername);
    await this.loginWithInvalidCredentialsComponent.assertDataTestPasswordElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestPassword(dataTestPassword);
    await this.loginWithInvalidCredentialsComponent.assertDataTestLoginButtonElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestLoginButton();
    await this.inventoryComponent.assertDataTestInventoryContainerElementSection2();
  }
}
