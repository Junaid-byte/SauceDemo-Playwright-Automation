import type { Page } from '@playwright/test';
import { CartComponent } from '../../components/saucedemo/cart.component.js';
import { CheckoutCompleteComponent } from '../../components/saucedemo/checkout-complete.component.js';
import { CheckoutInformationComponent } from '../../components/saucedemo/checkout-information.component.js';
import { CheckoutOverviewComponent } from '../../components/saucedemo/checkout-overview.component.js';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';
import { LoginWithInvalidCredentialsComponent } from '../../components/saucedemo/login-with-invalid-credentials.component.js';

export class VerifySuccessfulEndToEndCheckoutPage {
  private readonly loginWithInvalidCredentialsComponent: LoginWithInvalidCredentialsComponent;
  private readonly inventoryComponent: InventoryComponent;
  private readonly cartComponent: CartComponent;
  private readonly checkoutInformationComponent: CheckoutInformationComponent;
  private readonly checkoutOverviewComponent: CheckoutOverviewComponent;
  private readonly checkoutCompleteComponent: CheckoutCompleteComponent;

  constructor(page: Page) {
    this.loginWithInvalidCredentialsComponent = new LoginWithInvalidCredentialsComponent(page);
    this.inventoryComponent = new InventoryComponent(page);
    this.cartComponent = new CartComponent(page);
    this.checkoutInformationComponent = new CheckoutInformationComponent(page);
    this.checkoutOverviewComponent = new CheckoutOverviewComponent(page);
    this.checkoutCompleteComponent = new CheckoutCompleteComponent(page);
  }

  /**
   * Runs the recorded "Verify Successful End-to-End Checkout" workflow end to end against
   * LoginWithInvalidCredentialsComponent, InventoryComponent, CartComponent,
   * CheckoutInformationComponent, CheckoutOverviewComponent and CheckoutCompleteComponent.
   */
  async verifySuccessfulEndToEndCheckout(
    dataTestUsername: string,
    dataTestPassword: string,
    dataTestFirstName: string,
    dataTestLastName: string,
    dataTestPostalCode: string,
  ): Promise<void> {
    await this.loginWithInvalidCredentialsComponent.open();
    await this.loginWithInvalidCredentialsComponent.assertLoginButtonContainerElementSection();
    await this.loginWithInvalidCredentialsComponent.dataTestUsername(dataTestUsername);
    await this.loginWithInvalidCredentialsComponent.assertDataTestPasswordElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestPassword(dataTestPassword);
    await this.loginWithInvalidCredentialsComponent.assertDataTestLoginButtonElementVisible();
    await this.loginWithInvalidCredentialsComponent.dataTestLoginButton();
    await this.inventoryComponent.assertFirstDataTestInventoryItemElementSection3();
    await this.inventoryComponent.dataTestAddToCartSauceLabsBackpack();
    await this.inventoryComponent.assertNth1DataTestInventoryItemElementSection();
    await this.inventoryComponent.dataTestAddToCartSauceLabsBikeLight();
    await this.inventoryComponent.assertDataTestShoppingCartLinkElementVisible();
    await this.inventoryComponent.dataTestShoppingCartLink();
    await this.cartComponent.assertDataTestCartListElementSection4();
    await this.cartComponent.dataTestCheckout();
    await this.checkoutInformationComponent.assertCheckoutInfoElementSection();
    await this.checkoutInformationComponent.dataTestFirstName(dataTestFirstName);
    await this.checkoutInformationComponent.assertDataTestLastNameElementVisible();
    await this.checkoutInformationComponent.dataTestLastName(dataTestLastName);
    await this.checkoutInformationComponent.assertDataTestPostalCodeElementVisible();
    await this.checkoutInformationComponent.dataTestPostalCode(dataTestPostalCode);
    await this.checkoutInformationComponent.assertCheckoutInfoElementSection2();
    await this.checkoutInformationComponent.dataTestContinue();
    await this.checkoutOverviewComponent.assertDataTestCartListElementSection();
    await this.checkoutOverviewComponent.dataTestFinish();
    await this.checkoutCompleteComponent.assertDataTestCheckoutCompleteContainerElementSection();
  }
}
