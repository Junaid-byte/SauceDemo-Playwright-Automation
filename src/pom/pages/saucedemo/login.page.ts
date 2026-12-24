import type { Page } from '@playwright/test';
import { LoginComponent } from '../../components/saucedemo/login.component.js';

export class LoginPage {
  private readonly loginComponent: LoginComponent;

  constructor(page: Page) {
    this.loginComponent = new LoginComponent(page);
  }

  /**
   * Opens the login screen, on the given base URL when there is one.
   */
  async open(baseUrl?: string): Promise<void> {
    await this.loginComponent.open(baseUrl);
  }

  /**
   * Logs in with the given account.
   */
  async login(username: string, password: string): Promise<void> {
    await this.loginComponent.login(username, password);
  }

  /**
   * Waits until login has succeeded and the product list is shown.
   */
  async waitForDashboard(timeout?: number): Promise<void> {
    await this.loginComponent.waitForDashboard(timeout);
  }
}
