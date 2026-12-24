import type { Page } from '@playwright/test';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';
import { LoginWithInvalidCredentialsComponent } from '../../components/saucedemo/login-with-invalid-credentials.component.js';
import { ProductDetailComponent } from '../../components/saucedemo/product-detail.component.js';

export class VerifyProductDetailsFunctionalityPage {
  private readonly loginWithInvalidCredentialsComponent: LoginWithInvalidCredentialsComponent;
  private readonly inventoryComponent: InventoryComponent;
  private readonly productDetailComponent: ProductDetailComponent;

  constructor(page: Page) {
    this.loginWithInvalidCredentialsComponent = new LoginWithInvalidCredentialsComponent(page);
    this.inventoryComponent = new InventoryComponent(page);
    this.productDetailComponent = new ProductDetailComponent(page);
  }

  /**
   * Runs the recorded "Verify Product Details Functionality" workflow end to end against
   * LoginWithInvalidCredentialsComponent, InventoryComponent and ProductDetailComponent.
   */
  async verifyProductDetailsFunctionality(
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
    await this.inventoryComponent.assertFirstDataTestInventoryItemElementSection();
    await this.inventoryComponent.dataTestItem4TitleLink();
    await this.productDetailComponent.assertDataTestSecondaryHeaderElementSection();
    await this.productDetailComponent.dataTestBackToProducts();
    await this.inventoryComponent.assertDataTestInventoryContainerElementVisible();
  }
}
