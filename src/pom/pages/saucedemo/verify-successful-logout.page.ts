import type { Page } from '@playwright/test';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';
import { LoginWithInvalidCredentialsComponent } from '../../components/saucedemo/login-with-invalid-credentials.component.js';
import { VerifySuccessfulLogoutComponent } from '../../components/saucedemo/verify-successful-logout.component.js';

export class VerifySuccessfulLogoutPage {
  private readonly loginWithInvalidCredentialsComponent: LoginWithInvalidCredentialsComponent;
  private readonly inventoryComponent: InventoryComponent;
  private readonly verifySuccessfulLogoutComponent: VerifySuccessfulLogoutComponent;

  constructor(page: Page) {
    this.loginWithInvalidCredentialsComponent = new LoginWithInvalidCredentialsComponent(page);
    this.inventoryComponent = new InventoryComponent(page);
    this.verifySuccessfulLogoutComponent = new VerifySuccessfulLogoutComponent(page);
  }

  /**
   * Runs the recorded "Verify Successful Logout" workflow end to end against
   * LoginWithInvalidCredentialsComponent, InventoryComponent and VerifySuccessfulLogoutComponent.
   */
  async verifySuccessfulLogout(dataTestUsername: string, dataTestPassword: string): Promise<void> {
    await this.loginWithInvalidCredentialsComponent.open();
    await this.loginWithInvalidCredentialsComponent.assertDataTestUsernameElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestUsername(dataTestUsername);
    await this.loginWithInvalidCredentialsComponent.assertDataTestPasswordElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestPassword(dataTestPassword);
    await this.loginWithInvalidCredentialsComponent.assertDataTestLoginButtonElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestLoginButton();
    await this.inventoryComponent.assertDataTestInventoryContainerElementSection8();
    await this.inventoryComponent.openMenu();
    await this.inventoryComponent.assertAllItemsDynamicElementSection();
    await this.inventoryComponent.dataTestLogoutSidebarLink();
    await this.verifySuccessfulLogoutComponent.assertDataTestLoginContainerElementVisible();
  }
}
