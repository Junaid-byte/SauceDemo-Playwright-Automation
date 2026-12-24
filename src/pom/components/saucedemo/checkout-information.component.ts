import { expect, type Locator, type Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class CheckoutInformationComponent extends BaseComponent {
  /**
   * Returns the locator helper for data Test Checkout Info Container Element Locator.
   */
  readonly dataTestCheckoutInfoContainerElement: Locator;

  /**
   * Returns the locator helper for checkout Info Element Locator.
   */
  readonly checkoutInfoElement: Locator;

  /**
   * Returns the locator helper for data Test Continue Element Locator.
   */
  readonly dataTestContinueElement: Locator;

  /**
   * Returns the locator helper for nth1 Div Element Locator.
   */
  readonly nth1DivElement: Locator;

  /**
   * Returns the locator helper for data Test Error Element Locator.
   */
  readonly dataTestErrorElement: Locator;

  /**
   * Returns the locator helper for data Test First Name Element Locator.
   */
  readonly dataTestFirstNameElement: Locator;

  /**
   * Returns the locator helper for nth1 Div Element2 Locator.
   */
  readonly nth1DivElement2: Locator;

  /**
   * Returns the locator helper for data Test Last Name Element Locator.
   */
  readonly dataTestLastNameElement: Locator;

  /**
   * Returns the locator helper for nth1 Div Element3 Locator.
   */
  readonly nth1DivElement3: Locator;

  /**
   * Returns the locator helper for data Test Cancel Element Locator.
   */
  readonly dataTestCancelElement: Locator;

  /**
   * Returns the locator helper for data Test Postal Code Element Locator.
   */
  readonly dataTestPostalCodeElement: Locator;

  constructor(page: Page) {
    super(page);
    this.dataTestCheckoutInfoContainerElement = page.locator(
      '[data-test="checkout-info-container"]',
    );
    this.checkoutInfoElement = page.locator('.checkout_info');
    this.dataTestContinueElement = page.locator('[data-test="continue"]');
    this.nth1DivElement = page
      .locator('div')
      .filter({ hasText: /^Error: First Name is required$/ })
      .nth(1);
    this.dataTestErrorElement = page.locator('[data-test="error"]');
    this.dataTestFirstNameElement = page.locator('[data-test="firstName"]');
    this.nth1DivElement2 = page
      .locator('div')
      .filter({ hasText: /^Error: Last Name is required$/ })
      .nth(1);
    this.dataTestLastNameElement = page.locator('[data-test="lastName"]');
    this.nth1DivElement3 = page
      .locator('div')
      .filter({ hasText: /^Error: Postal Code is required$/ })
      .nth(1);

    this.dataTestCancelElement = page.locator('[data-test="cancel"]');

    this.dataTestPostalCodeElement = page.locator('[data-test="postalCode"]');
  }

  /**
   * Asserts that data Test Checkout Info Container Element, checkout Info Element and data Test
   * Continue Element are visible.
   */
  async assertDataTestCheckoutInfoContainerElementSection(): Promise<void> {
    await expect(this.dataTestCheckoutInfoContainerElement).toBeVisible();
    await expect(this.checkoutInfoElement).toBeVisible();
    await expect(this.dataTestContinueElement).toBeVisible();
  }

  /**
   * Clicks data Test Continue Element.
   */
  async dataTestContinue(): Promise<void> {
    await this.dataTestContinueElement.click();
  }

  /**
   * Asserts that nth1 Div Element, data Test Error Element and data Test First Name Element are
   * visible.
   */
  async assertNth1DivElementSection(): Promise<void> {
    await expect(this.nth1DivElement).toBeVisible();
    await expect(this.dataTestErrorElement).toBeVisible();
    await expect(this.dataTestFirstNameElement).toBeVisible();
  }

  /**
   * Fills data Test First Name Element.
   */
  async dataTestFirstName(dataTestFirstName: string): Promise<void> {
    await this.dataTestFirstNameElement.fill(dataTestFirstName);
  }

  /**
   * Asserts that data Test Continue Element is visible.
   */
  async assertDataTestContinueElementVisible(): Promise<void> {
    await expect(this.dataTestContinueElement).toBeVisible();
  }

  /**
   * Asserts that nth1 Div Element2, data Test Error Element and data Test Last Name Element are
   * visible.
   */
  async assertNth1DivElement2Section(): Promise<void> {
    await expect(this.nth1DivElement2).toBeVisible();
    await expect(this.dataTestErrorElement).toBeVisible();
    await expect(this.dataTestLastNameElement).toBeVisible();
  }

  /**
   * Fills data Test Last Name Element.
   */
  async dataTestLastName(dataTestLastName: string): Promise<void> {
    await this.dataTestLastNameElement.fill(dataTestLastName);
  }

  /**
   * Asserts that nth1 Div Element3 and data Test Error Element are visible.
   */
  async assertNth1DivElement3Section(): Promise<void> {
    await expect(this.nth1DivElement3).toBeVisible();
    await expect(this.dataTestErrorElement).toBeVisible();
  }

  /**
   * Asserts that data Test Cancel Element is visible.
   */
  async assertDataTestCancelElementVisible(): Promise<void> {
    await expect(this.dataTestCancelElement).toBeVisible();
  }

  /**
   * Clicks data Test Cancel Element.
   */
  async dataTestCancel(): Promise<void> {
    await this.dataTestCancelElement.click();
  }

  /**
   * Asserts that data Test Checkout Info Container Element and data Test Cancel Element are
   * visible.
   */
  async assertDataTestCheckoutInfoContainerElementSection2(): Promise<void> {
    await expect(this.dataTestCheckoutInfoContainerElement).toBeVisible();
    await expect(this.dataTestCancelElement).toBeVisible();
  }

  /**
   * Asserts that checkout Info Element and data Test First Name Element are visible.
   */
  async assertCheckoutInfoElementSection(): Promise<void> {
    await expect(this.checkoutInfoElement).toBeVisible();
    await expect(this.dataTestFirstNameElement).toBeVisible();
  }

  /**
   * Asserts that data Test Last Name Element is visible.
   */
  async assertDataTestLastNameElementVisible(): Promise<void> {
    await expect(this.dataTestLastNameElement).toBeVisible();
  }

  /**
   * Asserts that data Test Postal Code Element is visible.
   */
  async assertDataTestPostalCodeElementVisible(): Promise<void> {
    await expect(this.dataTestPostalCodeElement).toBeVisible();
  }

  /**
   * Fills data Test Postal Code Element.
   */
  async dataTestPostalCode(dataTestPostalCode: string): Promise<void> {
    await this.dataTestPostalCodeElement.fill(dataTestPostalCode);
  }

  /**
   * Asserts that checkout Info Element and data Test Continue Element are visible.
   */
  async assertCheckoutInfoElementSection2(): Promise<void> {
    await expect(this.checkoutInfoElement).toBeVisible();
    await expect(this.dataTestContinueElement).toBeVisible();
  }
}
