import { expect, type Locator, type Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class InventoryComponent extends BaseComponent {
  /**
   * Returns the locator helper for data Test Inventory Container Element Locator.
   */
  readonly dataTestInventoryContainerElement: Locator;

  /**
   * Returns the locator helper for swag Labs Element Locator.
   */
  readonly swagLabsElement: Locator;

  /**
   * Returns the locator helper for first Data Test Inventory Item Element Locator.
   */
  readonly firstDataTestInventoryItemElement: Locator;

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
   * Returns the locator helper for data Test Add To Cart Sauce Labs Backpack Element Locator.
   */
  readonly dataTestAddToCartSauceLabsBackpackElement: Locator;

  /**
   * Returns the locator helper for data Test Item4 Img Link Element Locator.
   */
  readonly dataTestItem4ImgLinkElement: Locator;

  /**
   * Returns the locator helper for nth1 Data Test Inventory Item Description Element Locator.
   */
  readonly nth1DataTestInventoryItemDescriptionElement: Locator;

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
   * Returns the locator helper for data Test Add To Cart Sauce Labs Bike Light Element Locator.
   */
  readonly dataTestAddToCartSauceLabsBikeLightElement: Locator;

  /**
   * Returns the locator helper for data Test Item0 Img Link Element Locator.
   */
  readonly dataTestItem0ImgLinkElement: Locator;

  /**
   * Returns the locator helper for nth2 Data Test Inventory Item Element Locator.
   */
  readonly nth2DataTestInventoryItemElement: Locator;

  /**
   * Returns the locator helper for data Test Item1 Title Link Element Locator.
   */
  readonly dataTestItem1TitleLinkElement: Locator;

  /**
   * Returns the locator helper for get Your Testing Superhero On Element Locator.
   */
  readonly getYourTestingSuperheroOnElement: Locator;

  /**
   * Returns the locator helper for nth2 Data Test Inventory Item Price Element Locator.
   */
  readonly nth2DataTestInventoryItemPriceElement: Locator;

  /**
   * Returns the locator helper for data Test Add To Cart Sauce Labs Bolt TShirt Element Locator.
   */
  readonly dataTestAddToCartSauceLabsBoltTShirtElement: Locator;

  /**
   * Returns the locator helper for data Test Item1 Img Link Element Locator.
   */
  readonly dataTestItem1ImgLinkElement: Locator;

  /**
   * Returns the locator helper for nth3 Data Test Inventory Item Element Locator.
   */
  readonly nth3DataTestInventoryItemElement: Locator;

  /**
   * Returns the locator helper for data Test Item5 Title Link Element Locator.
   */
  readonly dataTestItem5TitleLinkElement: Locator;

  /**
   * Returns the locator helper for it SNot Every Day That You Element Locator.
   */
  readonly itSNotEveryDayThatYouElement: Locator;

  /**
   * Returns the locator helper for n4999 Element Locator.
   */
  readonly n4999Element: Locator;

  /**
   * Returns the locator helper for data Test Add To Cart Sauce Labs Fleece Jacket Element Locator.
   */
  readonly dataTestAddToCartSauceLabsFleeceJacketElement: Locator;

  /**
   * Returns the locator helper for data Test Item5 Img Link Element Locator.
   */
  readonly dataTestItem5ImgLinkElement: Locator;

  /**
   * Returns the locator helper for nth4 Data Test Inventory Item Element Locator.
   */
  readonly nth4DataTestInventoryItemElement: Locator;

  /**
   * Returns the locator helper for data Test Item2 Title Link Element Locator.
   */
  readonly dataTestItem2TitleLinkElement: Locator;

  /**
   * Returns the locator helper for rib Snap Infant Onesie For Element Locator.
   */
  readonly ribSnapInfantOnesieForElement: Locator;

  /**
   * Returns the locator helper for n799 Element Locator.
   */
  readonly n799Element: Locator;

  /**
   * Returns the locator helper for data Test Add To Cart Sauce Labs Onesie Element Locator.
   */
  readonly dataTestAddToCartSauceLabsOnesieElement: Locator;

  /**
   * Returns the locator helper for data Test Item2 Img Link Element Locator.
   */
  readonly dataTestItem2ImgLinkElement: Locator;

  /**
   * Returns the locator helper for nth5 Data Test Inventory Item Element Locator.
   */
  readonly nth5DataTestInventoryItemElement: Locator;

  /**
   * Returns the locator helper for data Test Item3 Title Link Element Locator.
   */
  readonly dataTestItem3TitleLinkElement: Locator;

  /**
   * Returns the locator helper for this Classic Sauce Labs TElement Locator.
   */
  readonly thisClassicSauceLabsTElement: Locator;

  /**
   * Returns the locator helper for nth5 Data Test Inventory Item Price Element Locator.
   */
  readonly nth5DataTestInventoryItemPriceElement: Locator;

  /**
   * Returns the locator helper for data Test Add To Cart Test Allthethings TShirt Red Element
   * Locator.
   */
  readonly dataTestAddToCartTestAllthethingsTShirtRedElement: Locator;

  /**
   * Returns the locator helper for data Test Item3 Img Link Element Locator.
   */
  readonly dataTestItem3ImgLinkElement: Locator;

  /**
   * Returns the locator helper for data Test Secondary Header Element Locator.
   */
  readonly dataTestSecondaryHeaderElement: Locator;

  /**
   * Returns the locator helper for data Test Product Sort Container Element Locator.
   */
  readonly dataTestProductSortContainerElement: Locator;

  /**
   * Returns the locator helper for nth1 Data Test Inventory Item Element Locator.
   */
  readonly nth1DataTestInventoryItemElement: Locator;

  /**
   * Returns the locator helper for data Test Inventory List Element Locator.
   */
  readonly dataTestInventoryListElement: Locator;

  /**
   * Returns the locator helper for name ATo ZName ATo ZElement Locator.
   */
  readonly nameAToZNameAToZElement: Locator;

  /**
   * Returns the locator helper for price Low To High Name ATo Element Locator.
   */
  readonly priceLowToHighNameAToElement: Locator;

  /**
   * Returns the locator helper for data Test Shopping Cart Link Element Locator.
   */
  readonly dataTestShoppingCartLinkElement: Locator;

  /**
   * Returns the locator helper for open Menu Button Locator.
   */
  readonly openMenuButton: Locator;

  /**
   * Returns the locator helper for data Test Logout Sidebar Link Element Locator.
   */
  readonly dataTestLogoutSidebarLinkElement: Locator;

  /**
   * Returns the locator helper for data Test Reset Sidebar Link Element Locator.
   */
  readonly dataTestResetSidebarLinkElement: Locator;

  /**
   * Returns the locator helper for data Test Remove Sauce Labs Backpack Element Locator.
   */
  readonly dataTestRemoveSauceLabsBackpackElement: Locator;

  /**
   * Returns the locator helper for data Test Remove Sauce Labs Bike Light Element Locator.
   */
  readonly dataTestRemoveSauceLabsBikeLightElement: Locator;

  /**
   * Returns the locator helper for data Test Remove Sauce Labs Bolt TShirt Element Locator.
   */
  readonly dataTestRemoveSauceLabsBoltTShirtElement: Locator;

  /**
   * Returns the locator helper for first Data Test Inventory Item Description Element Locator.
   */
  readonly firstDataTestInventoryItemDescriptionElement: Locator;

  /**
   * Returns the locator helper for first Data Test Inventory Item Price Element Locator.
   */
  readonly firstDataTestInventoryItemPriceElement: Locator;

  /**
   * Returns the locator helper for all Items Dynamic Element Locator.
   */
  readonly allItemsDynamicElement: Locator;

  constructor(page: Page) {
    super(page);
    this.dataTestInventoryContainerElement = page.locator('[data-test="inventory-container"]');
    this.swagLabsElement = page.getByText('Swag Labs');

    this.firstDataTestInventoryItemElement = page.locator('[data-test="inventory-item"]').first();
    this.dataTestItem4TitleLinkElement = page.locator('[data-test="item-4-title-link"]');
    this.carryAllTheThingsWithTheElement = page.getByText('carry.allTheThings() with the');
    this.n2999Element = page.getByText('$29.99');
    this.dataTestAddToCartSauceLabsBackpackElement = page.locator(
      '[data-test="add-to-cart-sauce-labs-backpack"]',
    );
    this.dataTestItem4ImgLinkElement = page.locator('[data-test="item-4-img-link"]');
    this.nth1DataTestInventoryItemDescriptionElement = page
      .locator('[data-test="inventory-item-description"]')
      .nth(1);
    this.dataTestItem0TitleLinkElement = page.locator('[data-test="item-0-title-link"]');
    this.aRedLightIsnTTheDesiredElement = page.getByText("A red light isn't the desired");
    this.n999Element = page.getByText('$9.99');
    this.dataTestAddToCartSauceLabsBikeLightElement = page.locator(
      '[data-test="add-to-cart-sauce-labs-bike-light"]',
    );
    this.dataTestItem0ImgLinkElement = page.locator('[data-test="item-0-img-link"]');
    this.nth2DataTestInventoryItemElement = page.locator('[data-test="inventory-item"]').nth(2);
    this.dataTestItem1TitleLinkElement = page.locator('[data-test="item-1-title-link"]');
    this.getYourTestingSuperheroOnElement = page.getByText('Get your testing superhero on');
    this.nth2DataTestInventoryItemPriceElement = page
      .locator('[data-test="inventory-item-price"]')
      .nth(2);
    this.dataTestAddToCartSauceLabsBoltTShirtElement = page.locator(
      '[data-test="add-to-cart-sauce-labs-bolt-t-shirt"]',
    );
    this.dataTestItem1ImgLinkElement = page.locator('[data-test="item-1-img-link"]');
    this.nth3DataTestInventoryItemElement = page.locator('[data-test="inventory-item"]').nth(3);
    this.dataTestItem5TitleLinkElement = page.locator('[data-test="item-5-title-link"]');
    this.itSNotEveryDayThatYouElement = page.getByText("It's not every day that you");
    this.n4999Element = page.getByText('$49.99');
    this.dataTestAddToCartSauceLabsFleeceJacketElement = page.locator(
      '[data-test="add-to-cart-sauce-labs-fleece-jacket"]',
    );
    this.dataTestItem5ImgLinkElement = page.locator('[data-test="item-5-img-link"]');
    this.nth4DataTestInventoryItemElement = page.locator('[data-test="inventory-item"]').nth(4);
    this.dataTestItem2TitleLinkElement = page.locator('[data-test="item-2-title-link"]');
    this.ribSnapInfantOnesieForElement = page.getByText('Rib snap infant onesie for');
    this.n799Element = page.getByText('$7.99');
    this.dataTestAddToCartSauceLabsOnesieElement = page.locator(
      '[data-test="add-to-cart-sauce-labs-onesie"]',
    );
    this.dataTestItem2ImgLinkElement = page.locator('[data-test="item-2-img-link"]');
    this.nth5DataTestInventoryItemElement = page.locator('[data-test="inventory-item"]').nth(5);
    this.dataTestItem3TitleLinkElement = page.locator('[data-test="item-3-title-link"]');
    this.thisClassicSauceLabsTElement = page.getByText('This classic Sauce Labs t-');
    this.nth5DataTestInventoryItemPriceElement = page
      .locator('[data-test="inventory-item-price"]')
      .nth(5);
    this.dataTestAddToCartTestAllthethingsTShirtRedElement = page.locator(
      '[data-test="add-to-cart-test.allthethings()-t-shirt-(red)"]',
    );
    this.dataTestItem3ImgLinkElement = page.locator('[data-test="item-3-img-link"]');

    this.dataTestSecondaryHeaderElement = page.locator('[data-test="secondary-header"]');
    this.dataTestProductSortContainerElement = page.locator('[data-test="product-sort-container"]');
    this.nth1DataTestInventoryItemElement = page.locator('[data-test="inventory-item"]').nth(1);
    this.dataTestInventoryListElement = page.locator('[data-test="inventory-list"]');
    this.nameAToZNameAToZElement = page.getByText('Name (A to Z)Name (A to Z)');
    this.priceLowToHighNameAToElement = page.getByText('Price (low to high)Name (A to');

    this.dataTestShoppingCartLinkElement = page.locator('[data-test="shopping-cart-link"]');

    this.openMenuButton = page.getByRole('button', { name: 'Open Menu' });
    this.dataTestLogoutSidebarLinkElement = page.locator('[data-test="logout-sidebar-link"]');

    this.dataTestResetSidebarLinkElement = page.locator('[data-test="reset-sidebar-link"]');
    this.dataTestRemoveSauceLabsBackpackElement = page.locator(
      '[data-test="remove-sauce-labs-backpack"]',
    );
    this.dataTestRemoveSauceLabsBikeLightElement = page.locator(
      '[data-test="remove-sauce-labs-bike-light"]',
    );

    this.dataTestRemoveSauceLabsBoltTShirtElement = page.locator(
      '[data-test="remove-sauce-labs-bolt-t-shirt"]',
    );

    this.firstDataTestInventoryItemDescriptionElement = page
      .locator('[data-test="inventory-item-description"]')
      .first();
    // Matched by data-test, not by text: visual_user gets random prices on every page load.
    this.firstDataTestInventoryItemPriceElement = page
      .locator('[data-test="inventory-item-price"]')
      .first();

    this.allItemsDynamicElement = page.getByText('All ItemsDynamic');
  }

  /**
   * Asserts that data Test Inventory Container Element and swag Labs Element are visible.
   */
  async assertDataTestInventoryContainerElementSection(): Promise<void> {
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
    await expect(this.swagLabsElement).toBeVisible();
  }

  /**
   * Asserts that swag Labs Element and data Test Inventory Container Element are visible.
   */
  async assertSwagLabsElementSection(): Promise<void> {
    await expect(this.swagLabsElement).toBeVisible();
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
  }

  /**
   * Asserts that data Test Inventory Container Element, first Data Test Inventory Item Element,
   * data Test Item4 Title Link Element, carry All The Things With The Element, n2999 Element, data
   * Test Add To Cart Sauce Labs Backpack Element, data Test Item4 Img Link Element, nth1 Data Test
   * Inventory Item Description Element, data Test Item0 Title Link Element, a Red Light Isn TThe
   * Desired Element, n999 Element, data Test Add To Cart Sauce Labs Bike Light Element, data Test
   * Item0 Img Link Element, nth2 Data Test Inventory Item Element, data Test Item1 Title Link
   * Element, get Your Testing Superhero On Element, nth2 Data Test Inventory Item Price Element,
   * data Test Add To Cart Sauce Labs Bolt TShirt Element, data Test Item1 Img Link Element, nth3
   * Data Test Inventory Item Element, data Test Item5 Title Link Element, it SNot Every Day That
   * You Element, n4999 Element, data Test Add To Cart Sauce Labs Fleece Jacket Element, data Test
   * Item5 Img Link Element, nth4 Data Test Inventory Item Element, data Test Item2 Title Link
   * Element, rib Snap Infant Onesie For Element, n799 Element, data Test Add To Cart Sauce Labs
   * Onesie Element, data Test Item2 Img Link Element, nth5 Data Test Inventory Item Element, data
   * Test Item3 Title Link Element, this Classic Sauce Labs TElement, nth5 Data Test Inventory Item
   * Price Element, data Test Add To Cart Test Allthethings TShirt Red Element and data Test Item3
   * Img Link Element are visible.
   */
  async assertDataTestInventoryContainerElementSection2(): Promise<void> {
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBackpackElement).toBeVisible();
    await expect(this.dataTestItem4ImgLinkElement).toBeVisible();
    await expect(this.nth1DataTestInventoryItemDescriptionElement).toBeVisible();
    await expect(this.dataTestItem0TitleLinkElement).toBeVisible();
    await expect(this.aRedLightIsnTTheDesiredElement).toBeVisible();
    await expect(this.n999Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBikeLightElement).toBeVisible();
    await expect(this.dataTestItem0ImgLinkElement).toBeVisible();
    await expect(this.nth2DataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem1TitleLinkElement).toBeVisible();
    await expect(this.getYourTestingSuperheroOnElement).toBeVisible();
    await expect(this.nth2DataTestInventoryItemPriceElement).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBoltTShirtElement).toBeVisible();
    await expect(this.dataTestItem1ImgLinkElement).toBeVisible();
    await expect(this.nth3DataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem5TitleLinkElement).toBeVisible();
    await expect(this.itSNotEveryDayThatYouElement).toBeVisible();
    await expect(this.n4999Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsFleeceJacketElement).toBeVisible();
    await expect(this.dataTestItem5ImgLinkElement).toBeVisible();
    await expect(this.nth4DataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem2TitleLinkElement).toBeVisible();
    await expect(this.ribSnapInfantOnesieForElement).toBeVisible();
    await expect(this.n799Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsOnesieElement).toBeVisible();
    await expect(this.dataTestItem2ImgLinkElement).toBeVisible();
    await expect(this.nth5DataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem3TitleLinkElement).toBeVisible();
    await expect(this.thisClassicSauceLabsTElement).toBeVisible();
    await expect(this.nth5DataTestInventoryItemPriceElement).toBeVisible();
    await expect(this.dataTestAddToCartTestAllthethingsTShirtRedElement).toBeVisible();
    await expect(this.dataTestItem3ImgLinkElement).toBeVisible();
  }

  /**
   * Asserts that data Test Secondary Header Element, data Test Product Sort Container Element, data
   * Test Inventory Container Element, first Data Test Inventory Item Element, nth1 Data Test
   * Inventory Item Description Element, nth1 Data Test Inventory Item Element, nth2 Data Test
   * Inventory Item Element, data Test Inventory List Element, nth3 Data Test Inventory Item
   * Element, nth4 Data Test Inventory Item Element and nth5 Data Test Inventory Item Element are
   * visible.
   */
  async assertDataTestSecondaryHeaderElementSection(): Promise<void> {
    await expect(this.dataTestSecondaryHeaderElement).toBeVisible();
    await expect(this.dataTestProductSortContainerElement).toBeVisible();
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.nth1DataTestInventoryItemDescriptionElement).toBeVisible();
    await expect(this.nth1DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth2DataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestInventoryListElement).toBeVisible();
    await expect(this.nth3DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth4DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth5DataTestInventoryItemElement).toBeVisible();
  }

  /**
   * Clicks name ATo ZName ATo ZElement.
   */
  async nameAToZNameAToZ(): Promise<void> {
    await this.nameAToZNameAToZElement.click();
  }

  /**
   * Selects an option in data Test Product Sort Container Element.
   */
  async dataTestProductSortContainer(dataTestProductSortContainer: string): Promise<void> {
    await this.dataTestProductSortContainerElement.selectOption(dataTestProductSortContainer);
  }

  /**
   * Asserts that data Test Product Sort Container Element, data Test Inventory List Element, first
   * Data Test Inventory Item Element, nth1 Data Test Inventory Item Element, nth2 Data Test
   * Inventory Item Element, nth3 Data Test Inventory Item Element, nth4 Data Test Inventory Item
   * Element and nth5 Data Test Inventory Item Element are visible.
   */
  async assertDataTestProductSortContainerElementSection(): Promise<void> {
    await expect(this.dataTestProductSortContainerElement).toBeVisible();
    await expect(this.dataTestInventoryListElement).toBeVisible();
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.nth1DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth2DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth3DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth4DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth5DataTestInventoryItemElement).toBeVisible();
  }

  /**
   * Asserts that data Test Product Sort Container Element, first Data Test Inventory Item Element,
   * nth1 Data Test Inventory Item Element, nth2 Data Test Inventory Item Element, nth3 Data Test
   * Inventory Item Element, nth4 Data Test Inventory Item Element and nth5 Data Test Inventory Item
   * Element are visible.
   */
  async assertDataTestProductSortContainerElementSection2(): Promise<void> {
    await expect(this.dataTestProductSortContainerElement).toBeVisible();
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.nth1DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth2DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth3DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth4DataTestInventoryItemElement).toBeVisible();
    await expect(this.nth5DataTestInventoryItemElement).toBeVisible();
  }

  /**
   * Clicks price Low To High Name ATo Element.
   */
  async priceLowToHighNameATo(): Promise<void> {
    await this.priceLowToHighNameAToElement.click();
  }

  /**
   * Asserts that first Data Test Inventory Item Element, data Test Item4 Title Link Element, carry
   * All The Things With The Element, n2999 Element, data Test Add To Cart Sauce Labs Backpack
   * Element and data Test Item4 Img Link Element are visible.
   */
  async assertFirstDataTestInventoryItemElementSection(): Promise<void> {
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBackpackElement).toBeVisible();
    await expect(this.dataTestItem4ImgLinkElement).toBeVisible();
  }

  /**
   * Clicks data Test Item4 Title Link Element.
   */
  async dataTestItem4TitleLink(): Promise<void> {
    await this.dataTestItem4TitleLinkElement.click();
  }

  /**
   * Asserts that data Test Inventory Container Element is visible.
   */
  async assertDataTestInventoryContainerElementVisible(): Promise<void> {
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
  }

  /**
   * Asserts that data Test Inventory Container Element, first Data Test Inventory Item Element,
   * nth1 Data Test Inventory Item Element, data Test Item4 Title Link Element, carry All The Things
   * With The Element, n2999 Element, data Test Add To Cart Sauce Labs Backpack Element, data Test
   * Item4 Img Link Element, data Test Item0 Title Link Element, a Red Light Isn TThe Desired
   * Element, n999 Element, data Test Add To Cart Sauce Labs Bike Light Element and data Test Item0
   * Img Link Element are visible.
   */
  async assertDataTestInventoryContainerElementSection3(): Promise<void> {
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.nth1DataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBackpackElement).toBeVisible();
    await expect(this.dataTestItem4ImgLinkElement).toBeVisible();
    await expect(this.dataTestItem0TitleLinkElement).toBeVisible();
    await expect(this.aRedLightIsnTTheDesiredElement).toBeVisible();
    await expect(this.n999Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBikeLightElement).toBeVisible();
    await expect(this.dataTestItem0ImgLinkElement).toBeVisible();
  }

  /**
   * Clicks data Test Add To Cart Sauce Labs Backpack Element.
   */
  async dataTestAddToCartSauceLabsBackpack(): Promise<void> {
    await this.dataTestAddToCartSauceLabsBackpackElement.click();
  }

  /**
   * Asserts that data Test Shopping Cart Link Element is visible.
   */
  async assertDataTestShoppingCartLinkElementVisible(): Promise<void> {
    await expect(this.dataTestShoppingCartLinkElement).toBeVisible();
  }

  /**
   * Clicks data Test Add To Cart Sauce Labs Bike Light Element.
   */
  async dataTestAddToCartSauceLabsBikeLight(): Promise<void> {
    await this.dataTestAddToCartSauceLabsBikeLightElement.click();
  }

  /**
   * Clicks data Test Shopping Cart Link Element.
   */
  async dataTestShoppingCartLink(): Promise<void> {
    await this.dataTestShoppingCartLinkElement.click();
  }

  /**
   * Asserts that data Test Inventory Container Element, first Data Test Inventory Item Element,
   * data Test Item4 Title Link Element, carry All The Things With The Element, n2999 Element, data
   * Test Add To Cart Sauce Labs Backpack Element and data Test Item4 Img Link Element are visible.
   */
  async assertDataTestInventoryContainerElementSection4(): Promise<void> {
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBackpackElement).toBeVisible();
    await expect(this.dataTestItem4ImgLinkElement).toBeVisible();
  }

  /**
   * Asserts that data Test Shopping Cart Link Element, nth1 Data Test Inventory Item Element, data
   * Test Item0 Title Link Element, a Red Light Isn TThe Desired Element, n999 Element, data Test
   * Add To Cart Sauce Labs Bike Light Element and data Test Item0 Img Link Element are visible.
   */
  async assertDataTestShoppingCartLinkElementSection(): Promise<void> {
    await expect(this.dataTestShoppingCartLinkElement).toBeVisible();
    await expect(this.nth1DataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem0TitleLinkElement).toBeVisible();
    await expect(this.aRedLightIsnTTheDesiredElement).toBeVisible();
    await expect(this.n999Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBikeLightElement).toBeVisible();
    await expect(this.dataTestItem0ImgLinkElement).toBeVisible();
  }

  /**
   * Asserts that data Test Shopping Cart Link Element and data Test Inventory Container Element are
   * visible.
   */
  async assertDataTestShoppingCartLinkElementSection2(): Promise<void> {
    await expect(this.dataTestShoppingCartLinkElement).toBeVisible();
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
  }

  /**
   * Clicks data Test Inventory Container Element.
   */
  async dataTestInventoryContainer(): Promise<void> {
    await this.dataTestInventoryContainerElement.click();
  }

  /**
   * Asserts that data Test Inventory Container Element, first Data Test Inventory Item Element,
   * data Test Item4 Title Link Element, carry All The Things With The Element, n2999 Element, data
   * Test Item4 Img Link Element and data Test Add To Cart Sauce Labs Backpack Element are visible.
   */
  async assertDataTestInventoryContainerElementSection5(): Promise<void> {
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestItem4ImgLinkElement).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBackpackElement).toBeVisible();
  }

  /**
   * Asserts that data Test Inventory Container Element, first Data Test Inventory Item Element,
   * data Test Item4 Title Link Element, carry All The Things With The Element, data Test Item4 Img
   * Link Element, n2999 Element and data Test Add To Cart Sauce Labs Backpack Element are visible.
   */
  async assertDataTestInventoryContainerElementSection6(): Promise<void> {
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.dataTestItem4ImgLinkElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBackpackElement).toBeVisible();
  }

  /**
   * Asserts that data Test Inventory Container Element and data Test Shopping Cart Link Element are
   * visible.
   */
  async assertDataTestInventoryContainerElementSection7(): Promise<void> {
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
    await expect(this.dataTestShoppingCartLinkElement).toBeVisible();
  }

  /**
   * Clicks open Menu Button.
   */
  async openMenu(): Promise<void> {
    await this.openMenuButton.click();
  }

  /**
   * Clicks data Test Logout Sidebar Link Element.
   */
  async dataTestLogoutSidebarLink(): Promise<void> {
    await this.dataTestLogoutSidebarLinkElement.click();
  }

  /**
   * Clicks data Test Reset Sidebar Link Element.
   */
  async dataTestResetSidebarLink(): Promise<void> {
    await this.dataTestResetSidebarLinkElement.click();
  }

  /**
   * Clicks data Test Remove Sauce Labs Backpack Element.
   */
  async dataTestRemoveSauceLabsBackpack(): Promise<void> {
    await this.dataTestRemoveSauceLabsBackpackElement.click();
  }

  /**
   * Clicks data Test Remove Sauce Labs Bike Light Element.
   */
  async dataTestRemoveSauceLabsBikeLight(): Promise<void> {
    await this.dataTestRemoveSauceLabsBikeLightElement.click();
  }

  /**
   * Asserts that nth2 Data Test Inventory Item Element, data Test Item1 Title Link Element, get
   * Your Testing Superhero On Element, nth2 Data Test Inventory Item Price Element, data Test Item1
   * Img Link Element and data Test Add To Cart Sauce Labs Bolt TShirt Element are visible.
   */
  async assertNth2DataTestInventoryItemElementSection(): Promise<void> {
    await expect(this.nth2DataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem1TitleLinkElement).toBeVisible();
    await expect(this.getYourTestingSuperheroOnElement).toBeVisible();
    await expect(this.nth2DataTestInventoryItemPriceElement).toBeVisible();
    await expect(this.dataTestItem1ImgLinkElement).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBoltTShirtElement).toBeVisible();
  }

  /**
   * Clicks data Test Add To Cart Sauce Labs Bolt TShirt Element.
   */
  async dataTestAddToCartSauceLabsBoltTShirt(): Promise<void> {
    await this.dataTestAddToCartSauceLabsBoltTShirtElement.click();
  }

  /**
   * Asserts that data Test Remove Sauce Labs Backpack Element is visible.
   */
  async assertDataTestRemoveSauceLabsBackpackElementVisible(): Promise<void> {
    await expect(this.dataTestRemoveSauceLabsBackpackElement).toBeVisible();
  }

  /**
   * Asserts that data Test Remove Sauce Labs Bike Light Element is visible.
   */
  async assertDataTestRemoveSauceLabsBikeLightElementVisible(): Promise<void> {
    await expect(this.dataTestRemoveSauceLabsBikeLightElement).toBeVisible();
  }

  /**
   * Asserts that data Test Remove Sauce Labs Bolt TShirt Element is visible.
   */
  async assertDataTestRemoveSauceLabsBoltTshirtElementVisible(): Promise<void> {
    await expect(this.dataTestRemoveSauceLabsBoltTShirtElement).toBeVisible();
  }

  /**
   * Clicks data Test Remove Sauce Labs Bolt TShirt Element.
   */
  async dataTestRemoveSauceLabsBoltTShirt(): Promise<void> {
    await this.dataTestRemoveSauceLabsBoltTShirtElement.click();
  }

  /**
   * Asserts that first Data Test Inventory Item Element, data Test Item4 Title Link Element, carry
   * All The Things With The Element, n2999 Element, data Test Item4 Img Link Element and data Test
   * Add To Cart Sauce Labs Backpack Element are visible.
   */
  async assertFirstDataTestInventoryItemElementSection2(): Promise<void> {
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.n2999Element).toBeVisible();
    await expect(this.dataTestItem4ImgLinkElement).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBackpackElement).toBeVisible();
  }

  /**
   * Asserts that first Data Test Inventory Item Description Element, data Test Item4 Title Link
   * Element, carry All The Things With The Element, data Test Item4 Img Link Element, first
   * Data Test Inventory Item Price Element and data Test Shopping Cart Link Element are visible.
   */
  async assertFirstDataTestInventoryItemDescriptionElementSection(): Promise<void> {
    await expect(this.firstDataTestInventoryItemDescriptionElement).toBeVisible();
    await expect(this.dataTestItem4TitleLinkElement).toBeVisible();
    await expect(this.carryAllTheThingsWithTheElement).toBeVisible();
    await expect(this.dataTestItem4ImgLinkElement).toBeVisible();
    await expect(this.firstDataTestInventoryItemPriceElement).toBeVisible();
    await expect(this.dataTestShoppingCartLinkElement).toBeVisible();
  }

  /**
   * Asserts that first Data Test Inventory Item Element and data Test Add To Cart Sauce Labs
   * Backpack Element are visible.
   */
  async assertFirstDataTestInventoryItemElementSection3(): Promise<void> {
    await expect(this.firstDataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBackpackElement).toBeVisible();
  }

  /**
   * Asserts that nth1 Data Test Inventory Item Element and data Test Add To Cart Sauce Labs Bike
   * Light Element are visible.
   */
  async assertNth1DataTestInventoryItemElementSection(): Promise<void> {
    await expect(this.nth1DataTestInventoryItemElement).toBeVisible();
    await expect(this.dataTestAddToCartSauceLabsBikeLightElement).toBeVisible();
  }

  /**
   * Asserts that data Test Inventory Container Element and open Menu Button are visible.
   */
  async assertDataTestInventoryContainerElementSection8(): Promise<void> {
    await expect(this.dataTestInventoryContainerElement).toBeVisible();
    await expect(this.openMenuButton).toBeVisible();
  }

  /**
   * Asserts that all Items Dynamic Element and data Test Logout Sidebar Link Element are visible.
   */
  async assertAllItemsDynamicElementSection(): Promise<void> {
    await expect(this.allItemsDynamicElement).toBeVisible();
    await expect(this.dataTestLogoutSidebarLinkElement).toBeVisible();
  }
}
