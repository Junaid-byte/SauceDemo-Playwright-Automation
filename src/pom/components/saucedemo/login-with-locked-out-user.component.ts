import { expect, type Locator, type Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class LoginWithLockedOutUserComponent extends BaseComponent {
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
   * Returns the locator helper for div Element Locator.
   */
  readonly divElement: Locator;

  /**
   * Returns the locator helper for data Test Error Element Locator.
   */
  readonly dataTestErrorElement: Locator;

  constructor(page: Page) {
    super(page);
    this.swagLabsElement = page.getByText('Swag Labs');
    this.nth4DivElement = page.locator('div').nth(4);
    this.loginButtonContainerElement = page.locator('#login_button_container');
    this.dataTestUsernameElement = page.locator('[data-test="username"]');
    this.dataTestPasswordElement = page.locator('[data-test="password"]');
    this.dataTestLoginButtonElement = page.locator('[data-test="login-button"]');
    this.divElement = page
      .locator('div')
      .filter({ hasText: /^Epic sadface: Sorry, this user has been locked out\.$/ });
    this.dataTestErrorElement = page.locator('[data-test="error"]');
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
   * Asserts that div Element and data Test Error Element are visible.
   */
  async assertDivElementSection(): Promise<void> {
    await expect(this.divElement).toBeVisible();
    await expect(this.dataTestErrorElement).toBeVisible();
  }
}
