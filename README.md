# Sauce Demo Test Automation Framework

An end-to-end test automation framework built with Playwright and TypeScript, following the Page Object
Model (POM). It automates the core user journeys of the [Sauce Demo](https://www.saucedemo.com/)
e-commerce application (login, products, cart and checkout) across Chromium, Firefox and WebKit. A
built-in record-and-generate pipeline (`npm run flow`) converts recorded browser sessions into
maintainable page objects and test specs.

> This is the quick-start. For step-by-step recipes (adding a component and page object, writing
> a test, debugging, CI, troubleshooting), see [PLAYBOOK.md](./PLAYBOOK.md).

## Test coverage

12 tests, each run in Chromium, Firefox and WebKit:

| Area     | Test                                      | What it checks                                                                           |
| -------- | ----------------------------------------- | ---------------------------------------------------------------------------------------- |
| Login    | Login with Valid Credentials              | A valid user reaches the products page                                                   |
| Login    | Login with Invalid Credentials            | An unknown user sees an error message                                                    |
| Login    | Login with locked-out User                | A locked-out user sees the "locked out" message                                          |
| Login    | Verify Successful Logout                  | Logging out from the menu returns to the login page                                      |
| Products | Verify Products Are Displayed After Login | Products are listed after login                                                          |
| Products | Verify Product Details Functionality      | A product opens with its details, and the back button returns to the list                |
| Products | Verify Product Sorting Functionality      | Each sort option can be selected and the products stay listed (the order is not checked) |
| Cart     | Verify Adding Multiple Products To Cart   | Two added products both appear in the cart                                               |
| Cart     | Verify Removing A Product From Cart       | Removing one of two products leaves only the other                                       |
| Checkout | Verify Checkout Form Validation           | First name, last name and postal code each show a "required" error                       |
| Checkout | Verify Cancel Checkout Functionality      | Cancelling checkout returns to the cart with the product still in it                     |
| Checkout | Verify Successful End-to-End Checkout     | Two products are bought, from login to the order confirmation                            |

## Structure

```
src/
  pom/components/saucedemo/  Sauce Demo components — the locators live here
  pom/pages/saucedemo/       Sauce Demo page objects — one per case, orchestrate components
  pom/sites.json             The websites under test: base URL and account profile
  fixtures/                  Playwright `test` extended with runtime values (baseUrl, credentials)
  cli/                       The commands behind `npm run flow`, `convert`, `review`, ...
  core/                      The record -> convert -> dedup generator pipeline, and the review queue
  agents/                    The five review agents (local TypeScript, no AI) and their orchestrator
  healer/                    The runtime self-healing locator engine
  reporters/                 Playwright reporters (clickable paths, healing report)
  utils/                     Shared helpers (env config, etc.)
tests/                       Specs, grouped by case
.claude/agents/              The agents' rule books (pom-architect.md also guides a manual recording)
```

The imports run one way only:

```text
tests/<case>/<case>.spec.ts
  →  src/pom/pages/saucedemo/<case>.page.ts
    →  src/pom/components/saucedemo/<screen>.component.ts
```

A component never imports a page object.

## Getting started

```bash
npm install
npx playwright install --with-deps
npm test                  # all 12 tests in Chromium, Firefox and WebKit
npm run test:chromium     # the same tests in Chromium only (faster)
npm run report            # open the HTML report
```

The Sauce Demo tests need no further setup: their URL comes from `src/pom/sites.json`, not from
`BASE_URL`, and each spec carries the demo account it uses.

To **record** new tests, create your local config and fill in the `saucedemo-user` account:

```bash
cp local.config.example.json local.config.json
```

## Scripts

| Script                  | Description                                |
| ----------------------- | ------------------------------------------ |
| `npm test`              | Run all tests headless across all browsers |
| `npm run test:chromium` | Run all tests in Chromium only             |
| `npm run test:headed`   | Run tests with a visible browser           |
| `npm run test:debug`    | Run tests with the Playwright Inspector    |
| `npm run codegen`       | Launch Playwright Codegen manually         |
| `npm run report`        | Open the last HTML test report             |
| `npm run lint`          | Lint the project                           |
| `npm run format`        | Format the project with Prettier           |
| `npm run flow`          | Record a flow **and** generate POM + spec  |
| `npm run record`        | Record a flow only (saves raw recording)   |
| `npm run convert`       | Turn a saved recording into POM + spec     |
| `npm run dedup`         | Check generated POM for duplicate locators |
| `npm run heal`          | Run a spec with the locator healer         |

## Record-to-POM pipeline

To record a browser flow and get Page Objects, a case component, fixture wiring and a spec
generated automatically, use one command:

```bash
npm run flow -- --case "Verify Cart Badge Count" --site saucedemo
```

A browser opens — perform the flow, then **close the browser window** to finish. The pipeline
then writes:

| Output           | Location                                                                         |
| ---------------- | -------------------------------------------------------------------------------- |
| Screen component | `src/pom/components/saucedemo/<screen>.component.ts` (class `<Screen>Component`) |
| Case page object | `src/pom/pages/saucedemo/<kebab-name>.page.ts` (class `<Name>Page`)              |
| Spec             | `tests/<case-slug>/<case-slug>.spec.ts`                                          |
| Raw recording    | `.automation/recordings/`                                                        |

`--site saucedemo` starts the recording on Sauce Demo and saves the files in its folders. Without it (or
a `--url` on that site), the flow is recorded against `BASE_URL`. Add `--force` to proceed past
duplicate-locator findings you've reviewed.

**Automatic review.** The generated code is then reviewed by five local agents: `import-guardian`,
`pom-architect`, `dedup-guardian` and `assertion-architect` check the files and apply only safe fixes,
then the new spec is played back once with the self-healing `locator-healer`. They are TypeScript in
`src/agents/` (AST rules, the dedup report and the playback's DOM evidence) and call no model or API.
The command prints a summary of every agent's result, and the results are
saved in `.automation/reviews/<case>.review.json`. `npm run review --status` (or
`npm run review -- --status`) shows them without running anything, `npm run review -- --case "..."`
re-runs what failed, and `QA_AUTO_REVIEW=off` skips the review. See "Automatic agent review" in
[PLAYBOOK.md](PLAYBOOK.md).

**Regenerating an existing case.** The page object and spec are rebuilt from the recording, so
`flow` and `convert` stop, without changing anything, if either file was edited after it was
generated or wasn't generated in this checkout (a fresh clone has no `.automation/` history). Add
`--overwrite` to replace them. Components are only ever added to.

### CLI options — `npm run flow`

| Flag                | Required | Description                                                                                                                                                                                                         |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--case`            | yes      | Case title, used to name generated files.                                                                                                                                                                           |
| `--url`             | no       | Recording start URL. Defaults to the site's URL with `--site`, otherwise `BASE_URL` / the resolved env.                                                                                                             |
| `--env`             | no       | Environment name. Defaults to `defaults.env` in `local.config.json`. Can't be combined with `--site`.                                                                                                               |
| `--site`            | no       | Website from `src/pom/sites.json`, e.g. `saucedemo`. Defaults to the site `--url` is on, or the default site.                                                                                                       |
| `--user`            | no       | User profile from `local.config.json`. Defaults to the site's profile (`saucedemo-user`), otherwise `defaults.user`.                                                                                                |
| `--force`           | no       | Proceed past blocking dedup findings.                                                                                                                                                                               |
| `--overwrite`       | no       | Rebuild this case's page object and spec even if they were edited since they were generated. Accepted by `convert` and `flow`.                                                                                      |
| `--unauthenticated` | no       | Public flow: no pre-login, no login block in the generated spec.                                                                                                                                                    |
| `--public`          | no       | Alias for `--unauthenticated`.                                                                                                                                                                                      |
| `--case-component`  | no       | Put every locator in one component named after the case, instead of routing each screen to the component that owns it. The escape hatch for a screen the resolver reuses wrongly. Accepted by `convert` and `flow`. |

### Authenticated Record & Play

`npm run flow` logs in for you before recording starts, using credentials from
`local.config.json` (gitignored — copy `local.config.example.json` and fill in real values, one
entry per user under `users`):

```bash
npm run flow -- --case "Verify Cart Badge Count" --site saucedemo                    # uses saucedemo-user
npm run flow -- --case "Verify Cart Badge Count" --site saucedemo --user <profile>   # another account you added
npm run flow -- --case "Login With Empty Fields" --site saucedemo --unauthenticated  # starts logged out
```

The selected user's credentials are passed to the existing `LoginPage` login flow
(`src/pom/pages/saucedemo/login.page.ts`) headlessly at the start of every run, before codegen opens — the
resulting Playwright `storageState` is written to `.auth/<site>.<user>.json`, replacing the previous
run's. Because the session is already authenticated when the recording browser opens, login is never
part of what gets recorded. The session is not saved back when the recording ends, so anything a
recording leaves in the browser (items in a cart, for example) never reaches the next one. The
password itself is still handed to `convert`, which writes it into the
generated spec's `testCredentials` constant — it's never printed to the console or logged.

The three stages can also be run individually — `npm run record`, then `npm run convert`, then
`npm run dedup`, all taking the same `--case "..."` value. `record` on its own only saves the raw
recording; it's `convert` that generates the page/component/spec files.

### Screens are detected from the URL behind each action

Playwright Codegen writes no line for a navigation caused by a click, so a recording on its own
cannot show where one screen ends and the next begins. `record` and `flow` therefore run the
recorder in-process and note the URL each action was performed on. When the recording ends, every
change of screen is written into it as a plain Playwright statement:

```ts
await page.locator('[data-test="shopping-cart-link"]').click();
await page.waitForURL('https://www.saucedemo.com/cart.html');
```

`convert` starts a new screen at each `page.goto(...)`, `page.waitForURL('<url>')` or
`expect(page).toHaveURL('<url>')` with a string URL, and routes each screen to its own component:
a click on Cart sends the cart's locators to `CartComponent`, not to `InventoryComponent`. A
recording without these lines, such as one made before this existed, converts as a single screen;
add the lines by hand after each click that changes screen to split it.

- **Screen names** come from the URL (`/cart.html` → `CartComponent`). Query strings and ids
  are ignored. When the URL segment isn't what the team calls the screen, map it in
  `src/pom/screens.saucedemo.json`: `{ "inventory-item.html": "ProductDetail" }`.
- **Fallback.** If the installed Playwright has no in-process recorder hook, recording falls back
  to `playwright codegen` with a warning, and the recording has no screen lines. Set
  `QA_RECORDER=codegen` to use codegen on purpose.
- **Concurrency.** `convert` takes the same per-file locks as the review agents
  (`.automation/locks/`), so it never writes a component while a background review is fixing it.

## Testing more than one website

Sauce Demo is the only website set up now. Each website is an entry in `src/pom/sites.json` and keeps
its files in folders of its own, so a `/cart` screen on one site is never merged into another site's
`CartComponent`. The framework also supports a default site, used when no `--site` is given; it has no
page objects in this project:

| What         | Default site              | `saucedemo`                                   |
| ------------ | ------------------------- | --------------------------------------------- |
| Page objects | `src/pom/pages/`          | `src/pom/pages/saucedemo/`                    |
| Components   | `src/pom/components/`     | `src/pom/components/saucedemo/`               |
| Screen names | `src/pom/screens.json`    | `src/pom/screens.saucedemo.json` (optional)   |
| Base URL     | `BASE_URL` / local config | `src/pom/sites.json`, `QA_SAUCEDEMO_BASE_URL` |
| Account      | `defaults.user`           | the `saucedemo-user` profile in local config  |

Add an account for the site under `users` in `local.config.json`:

```json
"saucedemo-user": { "username": "standard_user", "password": "..." }
```

Then record and run:

```bash
npm run flow -- --case "Verify Cart Badge Count" --site saucedemo
npx playwright test --grep @saucedemo --project=chromium
```

`--url` with an address on the site selects it too. Generated specs are tagged with the site's name and
carry `test.use({ site: 'saucedemo' })`, so `npm test` runs all sites together. Specs of every site share
`tests/`, so give each case a title of its own. When a spec uses the `testCredentials` fixture instead of
a recorded account, `QA_SAUCEDEMO_USER` and `QA_SAUCEDEMO_PASSWORD` override the profile.

**Adding another site:** add it to `src/pom/sites.json`, then write its login as
`src/pom/components/<site>/login.component.ts` and `src/pom/pages/<site>/login.page.ts`. Copy the
`saucedemo` pair; `LoginPage` must have `open()`, `login()` and `waitForDashboard()`. A site recorded only
with `--unauthenticated` needs no login files.

## Page Object Model conventions

The dependency runs **spec → page → component**, one way only.

- Every **component** extends `BaseComponent` (`src/pom/components/base.component.ts`), takes a
  `Page`, and owns one screen's locators — named after that screen and shared by every case that
  drives it, so a second case recording the same screen reuses it instead of declaring the same
  elements again. **It never imports a page object.**
- Locators are declared as readonly `Locator` properties, built once in the constructor from the
  `page` constructor parameter, each with a `Returns the locator helper for … Locator.` JSDoc
  block above it. Every method carries a JSDoc block too; `src/core/doc-comments.ts` generates both.
- Every **page object** is one per case, extends nothing, holds no locators, constructs the
  component(s) for the screens its flow visits, and exposes a single workflow method.
- Public methods are named for **user intent** (`login(...)`, `searchDocs(...)`), not raw
  Playwright calls — tests should never call `.click()`/`.fill()` directly.
- A spec imports `test`/`expect` from `src/fixtures/components.fixture.js` (not from
  `@playwright/test`) and constructs its own case page object with `new XPage(page)`. Nothing is
  registered per case in the fixtures — they supply `testBaseUrl` and `testCredentials` only.

## Self-healing locators

A broken POM locator, for example a renamed id or a changed button label, is healed during the test run.
The healer finds and verifies the intended element, retries the action once when that is safe, and
writes the repair to that one locator line in the component. It is local and deterministic: no AI is
involved. It doesn't heal server errors, failed page loads, login redirects, disabled or covered
controls, or failed assertions; those fail as before. Set `QA_LOCATOR_HEALER=off` to disable it, or
`report` to heal without writing files. On CI it reports and never writes. Reports go to
`.automation/locator-healer/reports/latest.md`.

After a run with a locator failure, the local `locator-healer` agent reports each one: HEALED (the
repair was verified and written), NEEDS_MANUAL_REVIEW (several candidates, so nothing was changed) or
FAILED (no element could be verified). It never guesses, and it uses no AI. The result is printed and
saved in `.automation/reviews/`. See the PLAYBOOK's "Self-healing locators" section.

## Recording new flows

Use the `pom-architect` agent (in `.claude/agents/`) to record a flow with Playwright Codegen and
have it converted into a component + page object + test automatically, or run
`npm run codegen -- <url>` to record manually and adapt the output by hand.

## CI

`.github/workflows/playwright.yml` runs the suite on every push/PR to `main` and uploads the
HTML report as a build artifact.
