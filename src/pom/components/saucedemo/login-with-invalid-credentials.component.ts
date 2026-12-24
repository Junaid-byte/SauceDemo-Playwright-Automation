import { expect, type Locator, type Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class LoginWithInvalidCredentialsComponent extends BaseComponent {
  /**
   * Returns the locator helper for swag Labs Element Locator.
   */
  readonly swagLabsElement: Locator;

  /**
   * Returns the locator helper for nth4 Div Element Locator.
   */
  readonly nth4DivElement: Locator;

  /**
   * Returns the locator helper for login Button Container Element Locator.
   */
  readonly loginButtonContainerElement: Locator;

  /**
   * Returns the locator helper for data Test Username Element Locator.
   */
  readonly dataTestUsernameElement: Locator;

  /**
   * Returns the locator helper for data Test Password Element Locator.
   */
  readonly dataTestPasswordElement: Locator;

  /**
   * Returns the locator helper for data Test Login Button Element Locator.
   */
  readonly dataTestLoginButtonElement: Locator;

  /**
   * Returns the locator helper for first Path Element Locator.
   */
  readonly firstPathElement: Locator;

  /**
   * Returns the locator helper for nth1 Svg Element Locator.
   */
  readonly nth1SvgElement: Locator;

  /**
   * Returns the locator helper for data Test Error Element Locator.
   */
  readonly dataTestErrorElement: Locator;

  /**
   * Returns the locator helper for div Element Locator.
   */
  readonly divElement: Locator;

  constructor(page: Page) {
    super(page);
    this.swagLabsElement = page.getByText('Swag Labs');
    this.nth4DivElement = page.locator('div').nth(4);
    this.loginButtonContainerElement = page.locator('#login_button_container');
    this.dataTestUsernameElement = page.locator('[data-test="username"]');
    this.dataTestPasswordElement = page.locator('[data-test="password"]');
    this.dataTestLoginButtonElement = page.locator('[data-test="login-button"]');
    this.firstPathElement = page.locator('path').first();
    this.nth1SvgElement = page.locator('svg').nth(1);
    this.dataTestErrorElement = page.locator('[data-test="error"]');
    this.divElement = page.locator('div').filter({
      hasText: /^Epic sadface: Username and password do not match any user in this service$/,
    });
  }

  /**
   * Opens https://www.saucedemo.com/, the entry point recorded for this case.
   */
  async open(): Promise<void> {
    await this.goto('https://www.saucedemo.com/');
  }

  /**
   * Asserts that swag Labs Element, nth4 Div Element, login Button Container Element and data Test
   * Username Element are visible.
   */
  async assertSwagLabsElementSection(): Promise<void> {
    await expect(this.swagLabsElement).toBeVisible();
    await expect(this.nth4DivElement).toBeVisible();
    await expect(this.loginButtonContainerElement).toBeVisible();
    await expect(this.dataTestUsernameElement).toBeVisible();
  }

  /**
   * Fills data Test Username Element.
   */
  async dataTestUsername(dataTestUsername: string): Promise<void> {
    await this.dataTestUsernameElement.fill(dataTestUsername);
  }

  /**
   * Asserts that data Test Password Element is visible.
   */
  async assertDataTestPasswordElementVisible(): Promise<void> {
    await expect(this.dataTestPasswordElement).toBeVisible();
  }

  /**
   * Fills data Test Password Element.
   */
  async dataTestPassword(dataTestPassword: string): Promise<void> {
    await this.dataTestPasswordElement.fill(dataTestPassword);
  }

  /**
   * Asserts that data Test Login Button Element is visible.
   */
  async assertDataTestLoginButtonElementVisible(): Promise<void> {
    await expect(this.dataTestLoginButtonElement).toBeVisible();
  }

  /**
   * Clicks data Test Login Button Element.
   */
  async dataTestLoginButton(): Promise<void> {
    await this.dataTestLoginButtonElement.click();
  }

  /**
   * Asserts that first Path Element, nth1 Svg Element, data Test Error Element and div Element are
   * visible.
   */
  async assertFirstPathElementSection(): Promise<void> {
    await expect(this.firstPathElement).toBeVisible();
    await expect(this.nth1SvgElement).toBeVisible();
    await expect(this.dataTestErrorElement).toBeVisible();
    await expect(this.divElement).toBeVisible();
  }

  /**
   * Asserts that nth4 Div Element is visible.
   */
  async assertNth4DivElementVisible(): Promise<void> {
    await expect(this.nth4DivElement).toBeVisible();
  }

  /**
   * Asserts that nth4 Div Element and data Test Username Element are visible.
   */
  async assertNth4DivElementSection(): Promise<void> {
    await expect(this.nth4DivElement).toBeVisible();
    await expect(this.dataTestUsernameElement).toBeVisible();
  }

  /**
   * Asserts that nth4 Div Element, login Button Container Element and data Test Username Element
   * are visible.
   */
  async assertNth4DivElementSection2(): Promise<void> {
    await expect(this.nth4DivElement).toBeVisible();
    await expect(this.loginButtonContainerElement).toBeVisible();
    await expect(this.dataTestUsernameElement).toBeVisible();
  }

  /**
   * Fills data Test Username Element, presses Tab on data Test Username Element, fills data Test
   * Password Element, then clicks data Test Login Button Element.
   */
  async dataTestLoginButton2(dataTestUsername: string, dataTestPassword: string): Promise<void> {
    await this.dataTestUsernameElement.fill(dataTestUsername);
    await this.dataTestUsernameElement.press('Tab');
    await this.dataTestPasswordElement.fill(dataTestPassword);
    await this.dataTestLoginButtonElement.click();
  }

  /**
   * Fills data Test Username Element, presses Tab on data Test Username Element, fills data Test
   * Password Element, presses Enter on data Test Password Element, then clicks data Test Login
   * Button Element.
   */
  async dataTestLoginButton3(dataTestUsername: string, dataTestPassword: string): Promise<void> {
    await this.dataTestUsernameElement.fill(dataTestUsername);
    await this.dataTestUsernameElement.press('Tab');
    await this.dataTestPasswordElement.fill(dataTestPassword);
    await this.dataTestPasswordElement.press('Enter');
    await this.dataTestLoginButtonElement.click();
  }

  /**
   * Asserts that data Test Username Element is visible.
   */
  async assertDataTestUsernameElementVisible(): Promise<void> {
    await expect(this.dataTestUsernameElement).toBeVisible();
  }

  /**
   * Asserts that login Button Container Element and data Test Username Element are visible.
   */
  async assertLoginButtonContainerElementSection(): Promise<void> {
    await expect(this.loginButtonContainerElement).toBeVisible();
    await expect(this.dataTestUsernameElement).toBeVisible();
  }
}
