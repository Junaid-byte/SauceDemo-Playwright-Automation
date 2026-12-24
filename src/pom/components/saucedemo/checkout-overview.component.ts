import { expect, type Locator, type Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class CheckoutOverviewComponent extends BaseComponent {
  /**
   * Returns the locator helper for data Test Cart List Element Locator.
   */
  readonly dataTestCartListElement: Locator;

  /**
   * Returns the locator helper for data Test Item4 Title Link Element Locator.
   */
  readonly dataTestItem4TitleLinkElement: Locator;

  /**
   * Returns the locator helper for carry All The Things With The Element Locator.
   */
  readonly carryAllTheThingsWithTheElement: Locator;

  /**
   * Returns the locator helper for first Data Test Item Quantity Element Locator.
   */
  readonly firstDataTestItemQuantityElement: Locator;

  /**
   * Returns the locator helper for n2999 Element Locator.
   */
  readonly n2999Element: Locator;

  /**
   * Returns the locator helper for n1 Sauce Labs Bike Light ARed Element Locator.
   */
  readonly n1SauceLabsBikeLightARedElement: Locator;

  /**
   * Returns the locator helper for data Test Item0 Title Link Element Locator.
   */
  readonly dataTestItem0TitleLinkElement: Locator;

  /**
   * Returns the locator helper for a Red Light Isn TThe Desired Element Locator.
   */
  readonly aRedLightIsnTTheDesiredElement: Locator;

  /**
   * Returns the locator helper for nth1 Data Test Item Quantity Element Locator.
   */
  readonly nth1DataTestItemQuantityElement: Locator;

  /**
   * Returns the locator helper for n999 Element Locator.
   */
  readonly n999Element: Locator;

  /**
   * Returns the locator helper for data Test Payment Info Label Element Locator.
   */
  readonly dataTestPaymentInfoLabelElement: Locator;

  /**
   * Returns the locator helper for data Test Payment Info Value Element Locator.
   */
  readonly dataTestPaymentInfoValueElement: Locator;

  /**
   * Returns the locator helper for data Test Shipping Info Label Element Locator.
   */
  readonly dataTestShippingInfoLabelElement: Locator;

  /**
   * Returns the locator helper for data Test Shipping Info Value Element Locator.
   */
  readonly dataTestShippingInfoValueElement: Locator;

  /**
   * Returns the locator helper for data Test Total Info Label Element Locator.
   */
  readonly dataTestTotalInfoLabelElement: Locator;

  /**
   * Returns the locator helper for data Test Subtotal Label Element Locator.
   */
  readonly dataTestSubtotalLabelElement: Locator;

  /**
   * Returns the locator helper for data Test Tax Label Element Locator.
   */
  readonly dataTestTaxLabelElement: Locator;

  /**
   * Returns the locator helper for data Test Total Label Element Locator.
   */
  readonly dataTestTotalLabelElement: Locator;

  /**
   * Returns the locator helper for data Test Finish Element Locator.
   */
  readonly dataTestFinishElement: Locator;

  constructor(page: Page) {
    super(page);
    this.dataTestCartListElement = page.locator('[data-test="cart-list"]');
    this.dataTestItem4TitleLinkElement = page.locator('[data-test="item-4-title-link"]');
    this.carryAllTheThingsWithTheElement = page.getByText('carry.allTheThings() with the');
    this.firstDataTestItemQuantityElement = page.locator('[data-test="item-quantity"]').first();
    this.n2999Element = page.getByText('$29.99');
    this.n1SauceLabsBikeLightARedElement = page.getByText('1Sauce Labs Bike LightA red');
    this.dataTestItem0TitleLinkElement = page.locator('[data-test="item-0-title-link"]');
    this.aRedLightIsnTTheDesiredElement = page.getByText("A red light isn't the desired");
    this.nth1DataTestItemQuantityElement = page.locator('[data-test="item-quantity"]').nth(1);
    this.n999Element = page.getByText('$9.99');
    this.dataTestPaymentInfoLabelElement = page.locator('[data-test="payment-info-label"]');
    this.dataTestPaymentInfoValueElement = page.locator('[data-test="payment-info-value"]');
    this.dataTestShippingInfoLabelElement = page.locator('[data-test="shipping-info-label"]');
    this.dataTestShippingInfoValueElement = page.locator('[data-test="shipping-info-value"]');
    this.dataTestTotalInfoLabelElement = page.locator('[data-test="total-info-label"]');
    this.dataTestSubtotalLabelElement = page.locator('[data-test="subtotal-label"]');
    this.dataTestTaxLabelElement = page.locator('[data-test="tax-label"]');
    this.dataTestTotalLabelElement = page.locator('[data-test="total-label"]');
    this.dataTestFinishElement = page.locator('[data-test="finish"]');
  }

  /**
   * Asserts that data Test Cart List Element, data Test Item4 Title Link Element, carry All The
   * Things With The Element, first Data Test Item Quantity Element, n2999 Element, n1 Sauce Labs
   * Bike Light ARed Element, data Test Item0 Title Link Element, a Red Light Isn TThe Desired
   * Element, nth1 Data Test Item Quantity Element, n999 Element, data Test Payment Info Label
   * Element, data Test Payment Info Value Element, data Test Shipping Info Label Element, data Test
   * Shipping Info Value Element, data Test Total Info Label Element, data Test Subtotal Label
   * Element, data Test Tax Label Element, data Test Total Label Element and data Test Finish
   * Element are visible.
   */
  async assertDataTestCartListElementSection(): Promise<void> {
    await expect(this.dataTestCartListElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.firstDataTestItemQuantityElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.n1SauceLabsBikeLightARedElement).toBeVisible();
    await expect(this.dataTestItem0TitleLinkElement).toBeVisible();
    await expect(this.aRedLightIsnTTheDesiredElement).toBeVisible();
    await expect(this.nth1DataTestItemQuantityElement).toBeVisible();
    await expect(this.n999Element).toBeVisible();
    await expect(this.dataTestPaymentInfoLabelElement).toBeVisible();
    await expect(this.dataTestPaymentInfoValueElement).toBeVisible();
    await expect(this.dataTestShippingInfoLabelElement).toBeVisible();
    await expect(this.dataTestShippingInfoValueElement).toBeVisible();
    await expect(this.dataTestTotalInfoLabelElement).toBeVisible();
    await expect(this.dataTestSubtotalLabelElement).toBeVisible();
    await expect(this.dataTestTaxLabelElement).toBeVisible();
    await expect(this.dataTestTotalLabelElement).toBeVisible();
    await expect(this.dataTestFinishElement).toBeVisible();
  }

  /**
   * Clicks data Test Finish Element.
   */
  async dataTestFinish(): Promise<void> {
    await this.dataTestFinishElement.click();
  }
}
