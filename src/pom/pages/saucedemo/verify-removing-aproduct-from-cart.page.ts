import type { Page } from '@playwright/test';
import { CartComponent } from '../../components/saucedemo/cart.component.js';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';
import { LoginWithInvalidCredentialsComponent } from '../../components/saucedemo/login-with-invalid-credentials.component.js';

export class VerifyRemovingAProductFromCartPage {
  private readonly loginWithInvalidCredentialsComponent: LoginWithInvalidCredentialsComponent;
  private readonly inventoryComponent: InventoryComponent;
  private readonly cartComponent: CartComponent;

  constructor(page: Page) {
    this.loginWithInvalidCredentialsComponent = new LoginWithInvalidCredentialsComponent(page);
    this.inventoryComponent = new InventoryComponent(page);
    this.cartComponent = new CartComponent(page);
  }

  /**
   * Runs the recorded "Verify Removing A Product From Cart" workflow end to end against
   * LoginWithInvalidCredentialsComponent, InventoryComponent and CartComponent.
   */
  async verifyRemovingAProductFromCart(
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
    await this.inventoryComponent.assertDataTestInventoryContainerElementSection4();
    await this.inventoryComponent.dataTestAddToCartSauceLabsBackpack();
    await this.inventoryComponent.assertDataTestShoppingCartLinkElementSection();
    await this.inventoryComponent.dataTestAddToCartSauceLabsBikeLight();
    await this.inventoryComponent.assertDataTestShoppingCartLinkElementVisible();
    await this.inventoryComponent.dataTestShoppingCartLink();
    await this.cartComponent.assertDataTestSecondaryHeaderElementSection2();
    await this.cartComponent.dataTestRemoveSauceLabsBackpack();
    await this.cartComponent.assertDataTestShoppingCartLinkElementSection();
    await this.cartComponent.dataTestContinueShopping();
    await this.inventoryComponent.assertDataTestShoppingCartLinkElementSection2();
    await this.inventoryComponent.dataTestInventoryContainer();
    // TODO(assertion-architect): The last step of this workflow is not verified by any assertion.
    // Confirm the outcome it should produce before asserting it here.
  }
}
