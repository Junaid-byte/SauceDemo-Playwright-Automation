import type { Page } from '@playwright/test';
import { CartComponent } from '../../components/saucedemo/cart.component.js';
import { CheckoutInformationComponent } from '../../components/saucedemo/checkout-information.component.js';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';
import { LoginWithInvalidCredentialsComponent } from '../../components/saucedemo/login-with-invalid-credentials.component.js';

export class VerifyCancelCheckoutFunctionalityPage {
  private readonly loginWithInvalidCredentialsComponent: LoginWithInvalidCredentialsComponent;
  private readonly inventoryComponent: InventoryComponent;
  private readonly cartComponent: CartComponent;
  private readonly checkoutInformationComponent: CheckoutInformationComponent;

  constructor(page: Page) {
    this.loginWithInvalidCredentialsComponent = new LoginWithInvalidCredentialsComponent(page);
    this.inventoryComponent = new InventoryComponent(page);
    this.cartComponent = new CartComponent(page);
    this.checkoutInformationComponent = new CheckoutInformationComponent(page);
  }

  /**
   * Runs the recorded "Verify Cancel Checkout Functionality" workflow end to end against
   * LoginWithInvalidCredentialsComponent, InventoryComponent, CartComponent and
   * CheckoutInformationComponent.
   */
  async verifyCancelCheckoutFunctionality(
    dataTestUsername: string,
    dataTestPassword: string,
  ): Promise<void> {
    await this.loginWithInvalidCredentialsComponent.open();
    await this.loginWithInvalidCredentialsComponent.assertDataTestUsernameElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestUsername(dataTestUsername);
    await this.loginWithInvalidCredentialsComponent.assertDataTestPasswordElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestPassword(dataTestPassword);
    await this.loginWithInvalidCredentialsComponent.assertDataTestLoginButtonElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestLoginButton();
    await this.inventoryComponent.assertFirstDataTestInventoryItemDescriptionElementSection();
    await this.inventoryComponent.dataTestAddToCartSauceLabsBackpack();
    await this.inventoryComponent.dataTestShoppingCartLink();
    await this.cartComponent.assertDataTestCartListElementSection3();
    await this.cartComponent.dataTestCheckout();
    await this.checkoutInformationComponent.assertDataTestCancelElementVisible();
    await this.checkoutInformationComponent.dataTestCancel();
    await this.cartComponent.assertDataTestInventoryItemElementVisible();
  }
}
