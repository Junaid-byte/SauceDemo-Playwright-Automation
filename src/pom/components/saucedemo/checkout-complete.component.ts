import { expect, type Locator, type Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class CheckoutCompleteComponent extends BaseComponent {
  /**
   * Returns the locator helper for data Test Checkout Complete Container Element Locator.
   */
  readonly dataTestCheckoutCompleteContainerElement: Locator;

  /**
   * Returns the locator helper for data Test Pony Express Element Locator.
   */
  readonly dataTestPonyExpressElement: Locator;

  /**
   * Returns the locator helper for data Test Complete Header Element Locator.
   */
  readonly dataTestCompleteHeaderElement: Locator;

  /**
   * Returns the locator helper for data Test Complete Text Element Locator.
   */
  readonly dataTestCompleteTextElement: Locator;

  /**
   * Returns the locator helper for data Test Back To Products Element Locator.
   */
  readonly dataTestBackToProductsElement: Locator;

  constructor(page: Page) {
    super(page);
    this.dataTestCheckoutCompleteContainerElement = page.locator(
      '[data-test="checkout-complete-container"]',
    );
    this.dataTestPonyExpressElement = page.locator('[data-test="pony-express"]');
    this.dataTestCompleteHeaderElement = page.locator('[data-test="complete-header"]');
    this.dataTestCompleteTextElement = page.locator('[data-test="complete-text"]');
    this.dataTestBackToProductsElement = page.locator('[data-test="back-to-products"]');
  }

  /**
   * Asserts that data Test Checkout Complete Container Element, data Test Pony Express Element,
   * data Test Complete Header Element, data Test Complete Text Element and data Test Back To
   * Products Element are visible.
   */
  async assertDataTestCheckoutCompleteContainerElementSection(): Promise<void> {
    await expect(this.dataTestCheckoutCompleteContainerElement).toBeVisible();
    await expect(this.dataTestPonyExpressElement).toBeVisible();
    await expect(this.dataTestCompleteHeaderElement).toBeVisible();
    await expect(this.dataTestCompleteTextElement).toBeVisible();
    await expect(this.dataTestBackToProductsElement).toBeVisible();
  }
}
