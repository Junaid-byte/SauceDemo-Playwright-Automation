import { expect, type Locator, type Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class CartComponent extends BaseComponent {
  /**
   * Returns the locator helper for data Test Secondary Header Element Locator.
   */
  readonly dataTestSecondaryHeaderElement: Locator;

  /**
   * Returns the locator helper for data Test Cart List Element Locator.
   */
  readonly dataTestCartListElement: Locator;

  /**
   * Returns the locator helper for n1 Sauce Labs Backpackcarry Element Locator.
   */
  readonly n1SauceLabsBackpackcarryElement: Locator;

  /**
   * Returns the locator helper for data Test Item4 Title Link Element Locator.
   */
  readonly dataTestItem4TitleLinkElement: Locator;

  /**
   * Returns the locator helper for carry All The Things With The Element Locator.
   */
  readonly carryAllTheThingsWithTheElement: Locator;

  /**
   * Returns the locator helper for n2999 Element Locator.
   */
  readonly n2999Element: Locator;

  /**
   * Returns the locator helper for data Test Remove Sauce Labs Backpack Element Locator.
   */
  readonly dataTestRemoveSauceLabsBackpackElement: Locator;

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
   * Returns the locator helper for n999 Element Locator.
   */
  readonly n999Element: Locator;

  /**
   * Returns the locator helper for data Test Remove Sauce Labs Bike Light Element Locator.
   */
  readonly dataTestRemoveSauceLabsBikeLightElement: Locator;

  /**
   * Returns the locator helper for continue Shopping Checkout Element Locator.
   */
  readonly continueShoppingCheckoutElement: Locator;

  /**
   * Returns the locator helper for first Data Test Item Quantity Element Locator.
   */
  readonly firstDataTestItemQuantityElement: Locator;

  /**
   * Returns the locator helper for nth1 Data Test Item Quantity Element Locator.
   */
  readonly nth1DataTestItemQuantityElement: Locator;

  /**
   * Returns the locator helper for data Test Shopping Cart Link Element Locator.
   */
  readonly dataTestShoppingCartLinkElement: Locator;

  /**
   * Returns the locator helper for data Test Inventory Item Element Locator.
   */
  readonly dataTestInventoryItemElement: Locator;

  /**
   * Returns the locator helper for data Test Inventory Item Desc Element Locator.
   */
  readonly dataTestInventoryItemDescElement: Locator;

  /**
   * Returns the locator helper for data Test Inventory Item Price Element Locator.
   */
  readonly dataTestInventoryItemPriceElement: Locator;

  /**
   * Returns the locator helper for data Test Item Quantity Element Locator.
   */
  readonly dataTestItemQuantityElement: Locator;

  /**
   * Returns the locator helper for data Test Continue Shopping Element Locator.
   */
  readonly dataTestContinueShoppingElement: Locator;

  /**
   * Returns the locator helper for data Test Checkout Element Locator.
   */
  readonly dataTestCheckoutElement: Locator;

  /**
   * Returns the locator helper for n1 Sauce Labs Bolt TShirt Get Element Locator.
   */
  readonly n1SauceLabsBoltTShirtGetElement: Locator;

  /**
   * Returns the locator helper for data Test Item1 Title Link Element Locator.
   */
  readonly dataTestItem1TitleLinkElement: Locator;

  /**
   * Returns the locator helper for get Your Testing Superhero On Element Locator.
   */
  readonly getYourTestingSuperheroOnElement: Locator;

  /**
   * Returns the locator helper for nth2 Data Test Item Quantity Element Locator.
   */
  readonly nth2DataTestItemQuantityElement: Locator;

  /**
   * Returns the locator helper for n1599 Element Locator.
   */
  readonly n1599Element: Locator;

  /**
   * Returns the locator helper for data Test Remove Sauce Labs Bolt TShirt Element Locator.
   */
  readonly dataTestRemoveSauceLabsBoltTShirtElement: Locator;

  constructor(page: Page) {
    super(page);
    this.dataTestSecondaryHeaderElement = page.locator('[data-test="secondary-header"]');
    this.dataTestCartListElement = page.locator('[data-test="cart-list"]');
    this.n1SauceLabsBackpackcarryElement = page.getByText('1Sauce Labs Backpackcarry.');
    this.dataTestItem4TitleLinkElement = page.locator('[data-test="item-4-title-link"]');
    this.carryAllTheThingsWithTheElement = page.getByText('carry.allTheThings() with the');
    this.n2999Element = page.getByText('$29.99');
    this.dataTestRemoveSauceLabsBackpackElement = page.locator(
      '[data-test="remove-sauce-labs-backpack"]',
    );
    this.n1SauceLabsBikeLightARedElement = page.getByText('1Sauce Labs Bike LightA red');
    this.dataTestItem0TitleLinkElement = page.locator('[data-test="item-0-title-link"]');
    this.aRedLightIsnTTheDesiredElement = page.getByText("A red light isn't the desired");
    this.n999Element = page.getByText('$9.99');
    this.dataTestRemoveSauceLabsBikeLightElement = page.locator(
      '[data-test="remove-sauce-labs-bike-light"]',
    );
    this.continueShoppingCheckoutElement = page.getByText('Continue ShoppingCheckout');
    this.firstDataTestItemQuantityElement = page.locator('[data-test="item-quantity"]').first();
    this.nth1DataTestItemQuantityElement = page.locator('[data-test="item-quantity"]').nth(1);

    this.dataTestShoppingCartLinkElement = page.locator('[data-test="shopping-cart-link"]');
    this.dataTestInventoryItemElement = page.locator('[data-test="inventory-item"]');
    this.dataTestInventoryItemDescElement = page.locator('[data-test="inventory-item-desc"]');
    this.dataTestInventoryItemPriceElement = page.locator('[data-test="inventory-item-price"]');
    this.dataTestItemQuantityElement = page.locator('[data-test="item-quantity"]');
    this.dataTestContinueShoppingElement = page.locator('[data-test="continue-shopping"]');

    this.dataTestCheckoutElement = page.locator('[data-test="checkout"]');

    this.n1SauceLabsBoltTShirtGetElement = page.getByText('1Sauce Labs Bolt T-ShirtGet');
    this.dataTestItem1TitleLinkElement = page.locator('[data-test="item-1-title-link"]');
    this.getYourTestingSuperheroOnElement = page.getByText('Get your testing superhero on');
    this.nth2DataTestItemQuantityElement = page.locator('[data-test="item-quantity"]').nth(2);
    this.n1599Element = page.getByText('$15.99');
    this.dataTestRemoveSauceLabsBoltTShirtElement = page.locator(
      '[data-test="remove-sauce-labs-bolt-t-shirt"]',
    );
  }

  /**
   * Asserts that data Test Secondary Header Element, data Test Cart List Element, n1 Sauce Labs
   * Backpackcarry Element, data Test Item4 Title Link Element, carry All The Things With The
   * Element, n2999 Element, data Test Remove Sauce Labs Backpack Element, n1 Sauce Labs Bike Light
   * ARed Element, data Test Item0 Title Link Element, a Red Light Isn TThe Desired Element, n999
   * Element, data Test Remove Sauce Labs Bike Light Element, continue Shopping Checkout Element,
   * first Data Test Item Quantity Element and nth1 Data Test Item Quantity Element are visible.
   */
  async assertDataTestSecondaryHeaderElementSection(): Promise<void> {
    await expect(this.dataTestSecondaryHeaderElement).toBeVisible();
    await expect(this.dataTestCartListElement).toBeVisible();
    await expect(this.n1SauceLabsBackpackcarryElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestRemoveSauceLabsBackpackElement).toBeVisible();
    await expect(this.n1SauceLabsBikeLightARedElement).toBeVisible();
    await expect(this.dataTestItem0TitleLinkElement).toBeVisible();
    await expect(this.aRedLightIsnTTheDesiredElement).toBeVisible();
    await expect(this.n999Element).toBeVisible();
    await expect(this.dataTestRemoveSauceLabsBikeLightElement).toBeVisible();
    await expect(this.continueShoppingCheckoutElement).toBeVisible();
    await expect(this.firstDataTestItemQuantityElement).toBeVisible();
    await expect(this.nth1DataTestItemQuantityElement).toBeVisible();
  }

  /**
   * Asserts that data Test Secondary Header Element, data Test Cart List Element, n1 Sauce Labs
   * Backpackcarry Element, data Test Item4 Title Link Element, carry All The Things With The
   * Element, first Data Test Item Quantity Element, n2999 Element and data Test Remove Sauce Labs
   * Backpack Element are visible.
   */
  async assertDataTestSecondaryHeaderElementSection2(): Promise<void> {
    await expect(this.dataTestSecondaryHeaderElement).toBeVisible();
    await expect(this.dataTestCartListElement).toBeVisible();
    await expect(this.n1SauceLabsBackpackcarryElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.firstDataTestItemQuantityElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestRemoveSauceLabsBackpackElement).toBeVisible();
  }

  /**
   * Clicks data Test Remove Sauce Labs Backpack Element.
   */
  async dataTestRemoveSauceLabsBackpack(): Promise<void> {
    await this.dataTestRemoveSauceLabsBackpackElement.click();
  }

  /**
   * Asserts that data Test Shopping Cart Link Element, data Test Inventory Item Element, data Test
   * Item0 Title Link Element, data Test Inventory Item Desc Element, data Test Inventory Item Price
   * Element, data Test Remove Sauce Labs Bike Light Element, data Test Item Quantity Element and
   * data Test Continue Shopping Element are visible.
   */
  async assertDataTestShoppingCartLinkElementSection(): Promise<void> {
    await expect(this.dataTestShoppingCartLinkElement).toBeVisible();
    await expect(this.dataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem0TitleLinkElement).toBeVisible();
    await expect(this.dataTestInventoryItemDescElement).toBeVisible();
    await expect(this.dataTestInventoryItemPriceElement).toBeVisible();
    await expect(this.dataTestRemoveSauceLabsBikeLightElement).toBeVisible();
    await expect(this.dataTestItemQuantityElement).toBeVisible();
    await expect(this.dataTestContinueShoppingElement).toBeVisible();
  }

  /**
   * Clicks data Test Continue Shopping Element.
   */
  async dataTestContinueShopping(): Promise<void> {
    await this.dataTestContinueShoppingElement.click();
  }

  /**
   * Asserts that data Test Cart List Element, data Test Inventory Item Element, data Test Item4
   * Title Link Element, data Test Inventory Item Desc Element, data Test Item Quantity Element,
   * data Test Inventory Item Price Element, data Test Remove Sauce Labs Backpack Element and data
   * Test Checkout Element are visible.
   */
  async assertDataTestCartListElementSection(): Promise<void> {
    await expect(this.dataTestCartListElement).toBeVisible();
    await expect(this.dataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.dataTestInventoryItemDescElement).toBeVisible();
    await expect(this.dataTestItemQuantityElement).toBeVisible();
    await expect(this.dataTestInventoryItemPriceElement).toBeVisible();
    await expect(this.dataTestRemoveSauceLabsBackpackElement).toBeVisible();
    await expect(this.dataTestCheckoutElement).toBeVisible();
  }

  /**
   * Clicks data Test Checkout Element.
   */
  async dataTestCheckout(): Promise<void> {
    await this.dataTestCheckoutElement.click();
  }

  /**
   * Clicks data Test Remove Sauce Labs Bike Light Element.
   */
  async dataTestRemoveSauceLabsBikeLight(): Promise<void> {
    await this.dataTestRemoveSauceLabsBikeLightElement.click();
  }

  /**
   * Asserts that data Test Cart List Element, n1 Sauce Labs Backpackcarry Element, data Test Item4
   * Title Link Element, first Data Test Item Quantity Element, carry All The Things With The
   * Element, n2999 Element, data Test Remove Sauce Labs Backpack Element, n1 Sauce Labs Bike Light
   * ARed Element, data Test Item0 Title Link Element, a Red Light Isn TThe Desired Element, n999
   * Element, nth1 Data Test Item Quantity Element, data Test Remove Sauce Labs Bike Light Element,
   * n1 Sauce Labs Bolt TShirt Get Element, data Test Item1 Title Link Element, get Your Testing
   * Superhero On Element, nth2 Data Test Item Quantity Element, n1599 Element, data Test Remove
   * Sauce Labs Bolt TShirt Element and data Test Checkout Element are visible.
   */
  async assertDataTestCartListElementSection2(): Promise<void> {
    await expect(this.dataTestCartListElement).toBeVisible();
    await expect(this.n1SauceLabsBackpackcarryElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.firstDataTestItemQuantityElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestRemoveSauceLabsBackpackElement).toBeVisible();
    await expect(this.n1SauceLabsBikeLightARedElement).toBeVisible();
    await expect(this.dataTestItem0TitleLinkElement).toBeVisible();
    await expect(this.aRedLightIsnTTheDesiredElement).toBeVisible();
    await expect(this.n999Element).toBeVisible();
    await expect(this.nth1DataTestItemQuantityElement).toBeVisible();
    await expect(this.dataTestRemoveSauceLabsBikeLightElement).toBeVisible();
    await expect(this.n1SauceLabsBoltTShirtGetElement).toBeVisible();
    await expect(this.dataTestItem1TitleLinkElement).toBeVisible();
    await expect(this.getYourTestingSuperheroOnElement).toBeVisible();
    await expect(this.nth2DataTestItemQuantityElement).toBeVisible();
    await expect(this.n1599Element).toBeVisible();
    await expect(this.dataTestRemoveSauceLabsBoltTShirtElement).toBeVisible();
    await expect(this.dataTestCheckoutElement).toBeVisible();
  }

  /**
   * Asserts that n1 Sauce Labs Backpackcarry Element, n1 Sauce Labs Bike Light ARed Element and n1
   * Sauce Labs Bolt TShirt Get Element are visible.
   */
  async assertN1SauceLabsBackpackcarryElementSection(): Promise<void> {
    await expect(this.n1SauceLabsBackpackcarryElement).toBeVisible();
    await expect(this.n1SauceLabsBikeLightARedElement).toBeVisible();
    await expect(this.n1SauceLabsBoltTShirtGetElement).toBeVisible();
  }

  /**
   * Asserts that data Test Inventory Item Element and data Test Checkout Element are visible.
   */
  async assertDataTestInventoryItemElementSection(): Promise<void> {
    await expect(this.dataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestCheckoutElement).toBeVisible();
  }

  /**
   * Asserts that data Test Inventory Item Element is visible.
   */
  async assertDataTestInventoryItemElementVisible(): Promise<void> {
    await expect(this.dataTestInventoryItemElement).toBeVisible();
  }

  /**
   * Asserts that data Test Cart List Element and data Test Checkout Element are visible.
   */
  async assertDataTestCartListElementSection3(): Promise<void> {
    await expect(this.dataTestCartListElement).toBeVisible();
    await expect(this.dataTestCheckoutElement).toBeVisible();
  }

  /**
   * Asserts that data Test Cart List Element, n1 Sauce Labs Backpackcarry Element, n1 Sauce Labs
   * Bike Light ARed Element and data Test Checkout Element are visible.
   */
  async assertDataTestCartListElementSection4(): Promise<void> {
    await expect(this.dataTestCartListElement).toBeVisible();
    await expect(this.n1SauceLabsBackpackcarryElement).toBeVisible();
    await expect(this.n1SauceLabsBikeLightARedElement).toBeVisible();
    await expect(this.dataTestCheckoutElement).toBeVisible();
  }
}
