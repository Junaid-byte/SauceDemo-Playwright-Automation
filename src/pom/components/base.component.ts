import type { Page } from '@playwright/test';

/** What every component shares, whichever site it belongs to. */
export abstract class BaseComponent {
  constructor(protected readonly page: Page) {}

  /**
   * Navigates to the given URL.
   */
  async goto(url: string): Promise<void> {
    await this.page.goto(url);
  }

  /**
   * Returns the title of the current page.
   */
  async title(): Promise<string> {
    return this.page.title();
  }

  /**
   * Waits for the current page to finish loading.
   */
  async waitForLoad(): Promise<void> {
    await this.page.waitForLoadState();
  }
}
