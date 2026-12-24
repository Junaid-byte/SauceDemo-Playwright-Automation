import path from 'node:path';
import { expect, test } from '../../src/fixtures/base.fixture.js';
import {
  configureLocatorHealer,
  currentHealEvents,
  resetLocatorHealer,
} from '../../src/healer/runtime.js';
import { HubLoginComponent } from './fixtures/components/hub/login.component.js';
import { ShopComponent } from './fixtures/shop.component.js';

// Browser scenarios for the self-healing locator engine, on local HTML only. They run through the
// real `locatorHealer` auto fixture from src/fixtures/base.fixture.ts, with the healer's POM root
// pointed at ./fixtures and persistence off: POM rewriting is covered on temporary copies in
// tests/unit/locator-healer.spec.ts, so these never write a file.

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

test.beforeEach(async ({}, testInfo) => {
  resetLocatorHealer();
  configureLocatorHealer({
    pomRoots: [FIXTURES],
    persist: false,
    probeMs: 1500,
    stateDir: testInfo.outputPath('healer-state'),
  });
});

test.afterAll(() => resetLocatorHealer());

const PRODUCT_CARD = (name: string) =>
  `<div class="card"><h5>${name}</h5><p>$ 11500</p>` +
  `<button class="btn w-10" onclick="document.body.dataset.added='${name}'">Add To Cart</button>` +
  `<button class="btn" onclick="document.body.dataset.viewed='${name}'">View</button></div>`;

test('a working locator is used as written and produces no heal event', async ({ page }) => {
  await page.setContent(
    `<button onclick="document.body.dataset.saved='yes'">Save</button><button>Cancel</button>`,
  );
  await new ShopComponent(page).save();
  await expect(page.locator('body')).toHaveAttribute('data-saved', 'yes');
  expect(currentHealEvents()).toEqual([]);
});

test('a broken CSS id is healed to a verified role locator and the click is retried', async ({ page }) => {
  await page.setContent(
    `<form onsubmit="return false"><input id="email" aria-label="Email">` +
      `<button id="login-btn" onclick="document.body.dataset.clicked='login'">Login</button>` +
      `<button type="button" onclick="document.body.dataset.clicked='cancel'">Cancel</button></form>`,
  );
  await new ShopComponent(page).login();

  await expect(page.locator('body')).toHaveAttribute('data-clicked', 'login');
  const [event] = currentHealEvents();
  expect(event?.status).toBe('HEALED_IN_MEMORY');
  expect(event?.failure.category).toBe('LOCATOR_MISSING');
  expect(event?.declaration).toMatchObject({
    file: 'tests/healer/fixtures/shop.component.ts',
    className: 'ShopComponent',
    property: 'loginButton',
    expression: "page.locator('#login-submit-old')",
    persistable: true,
  });
  expect(event?.replacement?.expression).toBe("page.getByRole('button', { name: 'Login', exact: true })");
  expect(event?.verification).toMatch(/^passed/);
  expect(event?.retry).toMatch(/^passed/);
});

test('a broken XPath is healed and the retried fill is confirmed by the field value', async ({ page }) => {
  await page.setContent(
    `<label for="email">Email address</label><input id="email" name="email" type="email">` +
      `<label for="pw">Password</label><input id="pw" type="password">`,
  );
  await new ShopComponent(page).enterEmail('jack@example.com');

  await expect(page.locator('#email')).toHaveValue('jack@example.com');
  await expect(page.locator('#pw')).toHaveValue('');
  const [event] = currentHealEvents();
  expect(event?.status).toBe('HEALED_IN_MEMORY');
  expect(event?.replacement?.expression).toBe(
    "page.getByRole('textbox', { name: 'Email address', exact: true })",
  );
  expect(event?.retry).toContain('the field now holds the intended value');
});

test('an outdated button selector is replaced with a semantic locator for the same button', async ({ page }) => {
  await page.setContent(
    `<button class="btn btn-secondary" onclick="document.body.dataset.clicked='shop'">Continue Shopping</button>` +
      `<button class="btn btn-primary" onclick="document.body.dataset.clicked='checkout'">Checkout</button>`,
  );
  await new ShopComponent(page).checkout();

  await expect(page.locator('body')).toHaveAttribute('data-clicked', 'checkout');
  expect(currentHealEvents()[0]?.replacement?.expression).toBe(
    "page.getByRole('button', { name: 'Checkout', exact: true })",
  );
});

test('a strict-mode violation is healed from the fingerprint to a unique, non-positional locator', async ({ page }) => {
  const shop = new ShopComponent(page);
  // While one product is listed the locator is unique, and the engine fingerprints its element.
  await page.setContent(PRODUCT_CARD('ZARA COAT 3'));
  await shop.addToCart();
  expect(currentHealEvents()).toEqual([]);

  // Later the page lists three products, so the same locator matches three buttons.
  await page.setContent(PRODUCT_CARD('ADIDAS ORIGINAL') + PRODUCT_CARD('ZARA COAT 3') + PRODUCT_CARD('IPHONE 13 PRO'));
  await shop.addToCart();

  await expect(page.locator('body')).toHaveAttribute('data-added', 'ZARA COAT 3');
  const [event] = currentHealEvents();
  expect(event?.status).toBe('HEALED_IN_MEMORY');
  expect(event?.failure.category).toBe('LOCATOR_AMBIGUOUS');
  expect(event?.replacement?.strategy).toBe('relational');
  expect(event?.replacement?.expression).toContain("name: 'ZARA COAT 3'");
  expect(event?.replacement?.expression).not.toMatch(/\.(nth|first|last)\(/);
});

test('several equally plausible elements are reported as ambiguous, never guessed', async ({ page }) => {
  await page.setContent(PRODUCT_CARD('ADIDAS ORIGINAL') + PRODUCT_CARD('ZARA COAT 3'));
  await expect(new ShopComponent(page).view()).rejects.toThrow(/strict mode violation/);

  await expect(page.locator('body')).not.toHaveAttribute('data-viewed', /.*/);
  const [event] = currentHealEvents();
  expect(event?.status).toBe('AMBIGUOUS');
  expect(event?.replacement).toBeUndefined();
  expect(event?.candidates?.length).toBeGreaterThanOrEqual(2);
});

test('a missing element with two equal candidates is reported, not guessed', async ({ page }) => {
  test.setTimeout(8000);
  await page.setContent(
    `<form><button type="button">Submit</button></form><form><button type="button">Submit</button></form>`,
  );
  await expect(new ShopComponent(page).submit()).rejects.toThrow(/locator\.click: Timeout/);
  expect(currentHealEvents()[0]?.status).toBe('AMBIGUOUS');
});

test.describe('failures that are not locator problems are not healed', () => {
  test.beforeEach(() => test.setTimeout(8000));

  test('an HTTP 500 page', async ({ page }) => {
    await page.route('http://healer.test/**', (route) =>
      route.fulfill({ status: 500, contentType: 'text/html', body: '<h1>Internal Server Error</h1>' }),
    );
    await page.goto('http://healer.test/app');
    await expect(new ShopComponent(page).login()).rejects.toThrow(/locator\.click: Timeout/);
    const [event] = currentHealEvents();
    expect(event?.status).toBe('NOT_LOCATOR');
    expect(event?.failure.reason).toContain('HTTP 500');
  });

  test('a failed page load', async ({ page }) => {
    await page.route('http://healer.test/next', (route) => route.abort('connectionrefused'));
    await page.setContent('<button>Login now</button>');
    await page.goto('http://healer.test/next').catch(() => undefined);
    await expect(new ShopComponent(page).login()).rejects.toThrow(/locator\.click: Timeout/);
    expect(currentHealEvents()[0]?.status).toBe('NOT_LOCATOR');
  });

  test('a redirect to the sign-in page', async ({ page }) => {
    await page.route('http://healer.test/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<h1>Sign in</h1><input type="email"><input type="password"><button>Sign in</button>',
      }),
    );
    await page.goto('http://healer.test/login?next=/cart');
    await expect(new ShopComponent(page).checkout()).rejects.toThrow(/Timeout/);
    const [event] = currentHealEvents();
    expect(event?.status).toBe('NOT_LOCATOR');
    expect(event?.failure.reason).toContain('authentication');
  });

  test('a disabled control', async ({ page }) => {
    await page.setContent('<button disabled>Save</button>');
    await expect(new ShopComponent(page).save()).rejects.toThrow(/Timeout/);
    const [event] = currentHealEvents();
    expect(event?.status).toBe('NOT_LOCATOR');
    expect(event?.failure.reason).toContain('disabled');
  });
});

test('with the healer disabled the original error is thrown and nothing is recorded', async ({ page }) => {
  configureLocatorHealer({ enabled: false });
  await page.setContent('<button id="login-btn">Login</button>');
  await expect(new ShopComponent(page).loginWithin(1000)).rejects.toThrow(
    /locator\.click: Timeout 1000ms exceeded/,
  );
  expect(currentHealEvents()).toEqual([]);
});

test.describe('an action that outlasts the probe window (1.5 s here) runs once', () => {
  test.beforeEach(() => test.setTimeout(10_000));

  test('slow typing is not started over', async ({ page }) => {
    await page.setContent('<input aria-label="Notes">');
    await new ShopComponent(page).typeNotes('abcdefghijklmnopqrstuvwxy');
    await expect(page.getByLabel('Notes')).toHaveValue('abcdefghijklmnopqrstuvwxy');
    expect(currentHealEvents()).toEqual([]);
  });

  test('a click whose handler is slow is not repeated', async ({ page }) => {
    await page.setContent(
      `<button onclick="document.body.dataset.saves=Number(document.body.dataset.saves||0)+1;` +
        `const t=Date.now();while(Date.now()-t<2500);">Save</button>`,
    );
    await new ShopComponent(page).save();
    await expect(page.locator('body')).toHaveAttribute('data-saves', '1');
    expect(currentHealEvents()).toEqual([]);
  });

  test('a submit the server answers slowly succeeds, with one request', async ({ page }) => {
    let requests = 0;
    await page.route('http://healer.test/**', async (route) => {
      if (!route.request().url().includes('/confirm')) {
        await route.fulfill({
          contentType: 'text/html',
          body: '<form action="/confirm"><button id="submit-old">Confirm Booking</button></form>',
        });
        return;
      }
      requests += 1;
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await route.fulfill({ contentType: 'text/html', body: '<h1>Booked</h1>' });
    });
    await page.goto('http://healer.test/book');
    await new ShopComponent(page).submit();
    await expect(page.getByRole('heading', { name: 'Booked' })).toBeVisible();
    expect(requests).toBe(1);
    expect(currentHealEvents()).toEqual([]);
  });

  test('an element that appears after the window is still acted on, once', async ({ page }) => {
    await page.setContent(
      `<p>Loading</p><script>setTimeout(() => { document.body.innerHTML = '<button id="submit-old" ` +
        `onclick="document.body.dataset.clicks=Number(document.body.dataset.clicks||0)+1">Go</button>'; }, 2500)</script>`,
    );
    await new ShopComponent(page).submit();
    await expect(page.locator('body')).toHaveAttribute('data-clicks', '1');
  });
});

test.describe('after a heal, every page is checked again', () => {
  const RENAMED = `<button id="login-btn" onclick="document.body.dataset.clicked='renamed'">Login</button>`;
  test.beforeEach(() => test.setTimeout(10_000));

  test('the original locator is used where it matches', async ({ page }) => {
    const shop = new ShopComponent(page);
    await page.setContent(RENAMED);
    await shop.login();
    expect(currentHealEvents()[0]?.status).toBe('HEALED_IN_MEMORY');

    await page.setContent(
      `<button id="login-submit-old" onclick="document.body.dataset.clicked='original'">Enter</button>`,
    );
    await shop.login();
    await expect(page.locator('body')).toHaveAttribute('data-clicked', 'original');
  });

  test('the replacement is used without healing again, also once the page has loaded', async ({ page }) => {
    const shop = new ShopComponent(page);
    await page.setContent(RENAMED);
    await shop.login();

    await page.setContent(
      `<p>Loading</p><script>setTimeout(() => { document.body.innerHTML = ${JSON.stringify(RENAMED)}; }, 500)</script>`,
    );
    await shop.login();
    await expect(page.locator('body')).toHaveAttribute('data-clicked', 'renamed');
    expect(currentHealEvents()).toHaveLength(1);
  });
});

test.describe('errors read as they would without the healer', () => {
  const thrownBy = (action: Promise<void>) =>
    action.then(
      () => undefined,
      (error: Error) => error,
    );
  const firstFrame = (error: Error | undefined) =>
    error?.stack?.split('\n').find((line) => /^\s+at /.test(line));

  test('a missing element: the POM line, and the whole time waited', async ({ page }) => {
    await page.setContent('<p>Nothing here</p>');
    const error = await thrownBy(new ShopComponent(page).loginWithin(3000));
    expect(error?.message).toContain('locator.click: Timeout 3000ms exceeded');
    expect(error?.stack).toContain('locator.click: Timeout 3000ms exceeded');
    expect(firstFrame(error)).toContain('shop.component.ts');
    expect(error?.stack).not.toMatch(/healer[\\/]runtime/);
  });

  test('an action issued by the test itself: the test’s line', async ({ page }) => {
    await page.setContent('<p>Nothing here</p>');
    const error = await thrownBy(page.locator('#nothing').click({ timeout: 500 }));
    expect(firstFrame(error)).toContain('locator-healer.spec.ts');
  });

  test('the steps in the report point at the POM line', async ({ page }, testInfo) => {
    await page.setContent('<button>Save</button>');
    await new ShopComponent(page).save();
    type Step = { title: string; location?: { file: string }; steps?: Step[] };
    const all = (steps: Step[]): Step[] => steps.flatMap((s) => [s, ...all(s.steps ?? [])]);
    const steps = all((testInfo as unknown as { _steps: Step[] })._steps);
    const click = steps.find((s) => /^Click/.test(s.title));
    expect(click?.location?.file).toContain('shop.component.ts');
  });
});

test.describe('a locator is only healed on its own site', () => {
  const FORM = '<button id="login-btn">Login</button>';
  test.beforeEach(async ({ page }) => {
    test.setTimeout(8000);
    configureLocatorHealer({
      sites: [{ name: 'hub', baseUrl: 'http://hub.test/', user: 'hub' }],
    });
    await page.route(/http:\/\/(hub|shop)\.test\//, (route) =>
      route.fulfill({ contentType: 'text/html', body: FORM }),
    );
  });

  test('a default-site component on another site’s page is reported, not healed', async ({ page }) => {
    await page.goto('http://hub.test/');
    await expect(new ShopComponent(page).login()).rejects.toThrow(/locator\.click: Timeout/);
    const [event] = currentHealEvents();
    expect(event?.status).toBe('NOT_LOCATOR');
    expect(event?.failure.reason).toContain('"hub" site');
    expect(event?.replacement).toBeUndefined();
  });

  test('another site’s component on the default site’s page is reported, not healed', async ({ page }) => {
    await page.goto('http://shop.test/');
    await expect(new HubLoginComponent(page).login()).rejects.toThrow(/locator\.click: Timeout/);
    expect(currentHealEvents()[0]?.status).toBe('NOT_LOCATOR');
  });

  test('a component on its own site is healed', async ({ page }) => {
    await page.goto('http://hub.test/');
    await new HubLoginComponent(page).login();
    expect(currentHealEvents()[0]?.status).toBe('HEALED_IN_MEMORY');
  });
});
