import { expect, type Locator, type Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class VerifySuccessfulLogoutComponent extends BaseComponent {
  /**
   * Returns the locator helper for data Test Login Container Element Locator.
   */
  readonly dataTestLoginContainerElement: Locator;

  constructor(page: Page) {
    super(page);
    this.dataTestLoginContainerElement = page.locator('[data-test="login-container"]');
  }

  /**
   * Asserts that data Test Login Container Element is visible.
   */
  async assertDataTestLoginContainerElementVisible(): Promise<void> {
    await expect(this.dataTestLoginContainerElement).toBeVisible();
  }
}
