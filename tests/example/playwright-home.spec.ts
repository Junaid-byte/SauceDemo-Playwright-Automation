import { test } from '../../src/fixtures/components.fixture.js';
import { HasTheCorrectTitlePage } from '../../src/pom/pages/has-the-correct-title.page.js';
import { NavigatesToTheDocsInstallationPageViaGetStartedPage } from '../../src/pom/pages/navigates-to-the-docs-installation-page-via-get-started.page.js';

test.describe('Playwright homepage', () => {
  test('has the correct title', async ({ page }) => {
    const hasTheCorrectTitlePage = new HasTheCorrectTitlePage(page);
    await hasTheCorrectTitlePage.hasTheCorrectTitle();
  });

  test('navigates to the docs installation page via Get started', async ({ page }) => {
    const navigatesToTheDocsInstallationPageViaGetStartedPage =
      new NavigatesToTheDocsInstallationPageViaGetStartedPage(page);
    await navigatesToTheDocsInstallationPageViaGetStartedPage.navigatesToTheDocsInstallationPageViaGetStarted();
  });
});
