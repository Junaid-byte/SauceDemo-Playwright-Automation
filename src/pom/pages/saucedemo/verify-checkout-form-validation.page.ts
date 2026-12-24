import type { Page } from '@playwright/test';
import { CartComponent } from '../../components/saucedemo/cart.component.js';
import { CheckoutInformationComponent } from '../../components/saucedemo/checkout-information.component.js';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';
import { LoginWithInvalidCredentialsComponent } from '../../components/saucedemo/login-with-invalid-credentials.component.js';

export class VerifyCheckoutFormValidationPage {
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
   * Runs the recorded "Verify Checkout Form Validation" workflow end to end against
   * LoginWithInvalidCredentialsComponent, InventoryComponent, CartComponent and
   * CheckoutInformationComponent.
   */
  async verifyCheckoutFormValidation(
    dataTestUsername: string,
    dataTestPassword: string,
    dataTestFirstName: string,
    dataTestLastName: string,
  ): Promise<void> {
    await this.loginWithInvalidCredentialsComponent.open();
    await this.loginWithInvalidCredentialsComponent.assertNth4DivElementSection();
    await this.loginWithInvalidCredentialsComponent.dataTestUsername(dataTestUsername);
    await this.loginWithInvalidCredentialsComponent.assertDataTestPasswordElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestPassword(dataTestPassword);
    await this.loginWithInvalidCredentialsComponent.assertDataTestLoginButtonElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestLoginButton();
    await this.inventoryComponent.assertDataTestInventoryContainerElementSection6();
    await this.inventoryComponent.dataTestAddToCartSauceLabsBackpack();
    await this.inventoryComponent.assertDataTestShoppingCartLinkElementVisible();
    await this.inventoryComponent.dataTestShoppingCartLink();
    await this.cartComponent.assertDataTestCartListElementSection();
    await this.cartComponent.dataTestCheckout();
    await this.checkoutInformationComponent.assertDataTestCheckoutInfoContainerElementSection();
    await this.checkoutInformationComponent.dataTestContinue();
    await this.checkoutInformationComponent.assertNth1DivElementSection();
    await this.checkoutInformationComponent.dataTestFirstName(dataTestFirstName);
    await this.checkoutInformationComponent.assertDataTestContinueElementVisible();
    await this.checkoutInformationComponent.dataTestContinue();
    await this.checkoutInformationComponent.assertNth1DivElement2Section();
    await this.checkoutInformationComponent.dataTestLastName(dataTestLastName);
    await this.checkoutInformationComponent.assertDataTestContinueElementVisible();
    await this.checkoutInformationComponent.dataTestContinue();
    await this.checkoutInformationComponent.assertNth1DivElement3Section();
  }
}
