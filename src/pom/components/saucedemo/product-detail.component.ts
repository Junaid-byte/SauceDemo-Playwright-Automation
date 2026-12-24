import { expect, type Locator, type Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class ProductDetailComponent extends BaseComponent {
  /**
   * Returns the locator helper for data Test Secondary Header Element Locator.
   */
  readonly dataTestSecondaryHeaderElement: Locator;

  /**
   * Returns the locator helper for nth4 Sauce Labs Backpackcarry Div Element Locator.
   */
  readonly nth4SauceLabsBackpackcarryDivElement: Locator;

  /**
   * Returns the locator helper for data Test Inventory Item Name Element Locator.
   */
  readonly dataTestInventoryItemNameElement: Locator;

  /**
   * Returns the locator helper for data Test Inventory Item Desc Element Locator.
   */
  readonly dataTestInventoryItemDescElement: Locator;

  /**
   * Returns the locator helper for data Test Inventory Item Price Element Locator.
   */
  readonly dataTestInventoryItemPriceElement: Locator;

  /**
   * Returns the locator helper for data Test Add To Cart Element Locator.
   */
  readonly dataTestAddToCartElement: Locator;

  /**
   * Returns the locator helper for data Test Item Sauce Labs Backpack Img Element Locator.
   */
  readonly dataTestItemSauceLabsBackpackImgElement: Locator;

  /**
   * Returns the locator helper for data Test Back To Products Element Locator.
   */
  readonly dataTestBackToProductsElement: Locator;

  constructor(page: Page) {
    super(page);
    this.dataTestSecondaryHeaderElement = page.locator('[data-test="secondary-header"]');
    this.nth4SauceLabsBackpackcarryDivElement = page
      .locator('div')
      .filter({ hasText: 'Sauce Labs Backpackcarry.' })
      .nth(4);
    this.dataTestInventoryItemNameElement = page.locator('[data-test="inventory-item-name"]');
    this.dataTestInventoryItemDescElement = page.locator('[data-test="inventory-item-desc"]');
    this.dataTestInventoryItemPriceElement = page.locator('[data-test="inventory-item-price"]');
    this.dataTestAddToCartElement = page.locator('[data-test="add-to-cart"]');
    this.dataTestItemSauceLabsBackpackImgElement = page.locator(
      '[data-test="item-sauce-labs-backpack-img"]',
    );
    this.dataTestBackToProductsElement = page.locator('[data-test="back-to-products"]');
  }

  /**
   * Asserts that data Test Secondary Header Element, nth4 Sauce Labs Backpackcarry Div Element,
   * data Test Inventory Item Name Element, data Test Inventory Item Desc Element, data Test
   * Inventory Item Price Element, data Test Add To Cart Element, data Test Item Sauce Labs Backpack
   * Img Element and data Test Back To Products Element are visible.
   */
  async assertDataTestSecondaryHeaderElementSection(): Promise<void> {
    await expect(this.dataTestSecondaryHeaderElement).toBeVisible();
    await expect(this.nth4SauceLabsBackpackcarryDivElement).toBeVisible();
    await expect(this.dataTestInventoryItemNameElement).toBeVisible();
    await expect(this.dataTestInventoryItemDescElement).toBeVisible();
    await expect(this.dataTestInventoryItemPriceElement).toBeVisible();
    await expect(this.dataTestAddToCartElement).toBeVisible();
    await expect(this.dataTestItemSauceLabsBackpackImgElement).toBeVisible();
    await expect(this.dataTestBackToProductsElement).toBeVisible();
  }

  /**
   * Clicks data Test Back To Products Element.
   */
  async dataTestBackToProducts(): Promise<void> {
    await this.dataTestBackToProductsElement.click();
  }
}
