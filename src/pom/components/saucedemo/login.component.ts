import type { Locator, Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

// The [data-test="..."] form is what Playwright Codegen records on this site, so a recorded login
// matches these locators and reuses them.
export class LoginComponent extends BaseComponent {
  /**
   * Returns the locator helper for username Input Locator.
   */
  readonly usernameInput: Locator;

  /**
   * Returns the locator helper for password Input Locator.
   */
  readonly passwordInput: Locator;

  /**
   * Returns the locator helper for login Button Locator.
   */
  readonly loginButton: Locator;

  /**
   * Returns the locator helper for error Message Locator.
   */
  readonly errorMessage: Locator;

  /**
   * Returns the locator helper for inventory Container Locator.
   */
  readonly inventoryContainer: Locator;

  constructor(page: Page) {
    super(page);
    this.usernameInput = page.locator('[data-test="username"]');
    this.passwordInput = page.locator('[data-test="password"]');
    this.loginButton = page.locator('[data-test="login-button"]');
    this.errorMessage = page.locator('[data-test="error"]');
    this.inventoryContainer = page.locator('[data-test="inventory-container"]');
  }

  /**
   * Opens the login screen, on the given base URL when there is one.
   */
  async open(baseUrl = 'https://www.saucedemo.com/'): Promise<void> {
    await this.goto(baseUrl);
  }

  /**
   * Fills username Input and password Input, then clicks login Button.
   */
  async login(username: string, password: string): Promise<void> {
    await this.usernameInput.fill(username);
    await this.passwordInput.fill(password);
    await this.loginButton.click();
  }

  /**
   * Waits for the product list, which only appears once login has succeeded.
   */
  async waitForDashboard(timeout = 15_000): Promise<void> {
    await this.inventoryContainer.waitFor({ state: 'visible', timeout });
  }
}
