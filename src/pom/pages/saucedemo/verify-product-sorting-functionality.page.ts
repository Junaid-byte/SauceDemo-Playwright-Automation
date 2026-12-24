import type { Page } from '@playwright/test';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';
import { LoginWithInvalidCredentialsComponent } from '../../components/saucedemo/login-with-invalid-credentials.component.js';

export class VerifyProductSortingFunctionalityPage {
  private readonly loginWithInvalidCredentialsComponent: LoginWithInvalidCredentialsComponent;
  private readonly inventoryComponent: InventoryComponent;

  constructor(page: Page) {
    this.loginWithInvalidCredentialsComponent = new LoginWithInvalidCredentialsComponent(page);
    this.inventoryComponent = new InventoryComponent(page);
  }

  /**
   * Runs the recorded "Verify Product Sorting Functionality" workflow end to end against
   * LoginWithInvalidCredentialsComponent and InventoryComponent.
   */
  async verifyProductSortingFunctionality(
    dataTestUsername: string,
    dataTestPassword: string,
    dataTestProductSortContainer: string,
    dataTestProductSortContainer2: string,
    dataTestProductSortContainer3: string,
  ): Promise<void> {
    await this.loginWithInvalidCredentialsComponent.open();
    await this.loginWithInvalidCredentialsComponent.assertNth4DivElementSection2();
    await this.loginWithInvalidCredentialsComponent.dataTestUsername(dataTestUsername);
    await this.loginWithInvalidCredentialsComponent.assertDataTestPasswordElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestPassword(dataTestPassword);
    await this.loginWithInvalidCredentialsComponent.assertDataTestLoginButtonElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestLoginButton();
    await this.inventoryComponent.assertDataTestSecondaryHeaderElementSection();
    await this.inventoryComponent.nameAToZNameAToZ();
    await this.inventoryComponent.dataTestProductSortContainer(dataTestProductSortContainer);
    await this.inventoryComponent.assertDataTestProductSortContainerElementSection();
    await this.inventoryComponent.dataTestProductSortContainer(dataTestProductSortContainer2);
    await this.inventoryComponent.assertDataTestProductSortContainerElementSection2();
    await this.inventoryComponent.priceLowToHighNameATo();
    await this.inventoryComponent.dataTestProductSortContainer(dataTestProductSortContainer3);
    await this.inventoryComponent.assertDataTestProductSortContainerElementSection2();
  }
}
