# Playbook

The contributor how-to guide for this framework. `README.md` is the quick-start; this is where
you come for the actual recipes — adding a component and its page object, writing a test,
recording a flow, debugging, and troubleshooting.

## The dependency direction (read this first)

Every case is three files, and the imports run one way only:

```text
tests/<case>/<case>.spec.ts
  →  src/pom/pages/saucedemo/<case>.page.ts
    →  src/pom/components/saucedemo/<screen>.component.ts
```

- The **component** holds one screen's locators and intent-named methods, is named after that
  screen, and is shared by every case that drives it. It extends `BaseComponent` and **never
  imports a page object**.
- The **page object** holds no locators. It extends nothing, constructs the component(s) for the
  screens its flow visits, and exposes one workflow method per case.
- Each website has its own folder. This project tests Sauce Demo, so its files live in `saucedemo/`.
- The **spec** imports and constructs its case page object — plus `LoginPage` when it needs the
  login block, and nothing else from `src/pom/`.

## Adding a new Component

1. Create a class under `src/pom/components/saucedemo/` that extends `BaseComponent`
   (`src/pom/components/base.component.ts`).
2. Declare locators as readonly `Locator` properties, built once in the constructor.
3. Name public methods for **user intent**, not raw actions — a test should never call
   `.click()`/`.fill()` directly on a locator it owns.
4. Locator priority (matches what Playwright Codegen itself prefers): `getByRole` >
   `getByLabel` > `getByPlaceholder` > `getByText` > `getByTestId`. Avoid CSS/XPath unless
   there's genuinely no better option. On Sauce Demo, the site's own `[data-test="..."]` attributes are
   stable test ids; Codegen records them and they are fine to use.
5. Give every locator and every method a JSDoc block. Locators take the fixed sentence
   `Returns the locator helper for <words> Locator.`, where `<words>` is the property name split on
   camelCase boundaries with each word's original casing kept (`saveButton` → `save Button`).
   Methods describe what they actually do, not their own name. `src/core/doc-comments.ts` is what
   the generator uses to produce these — reuse it rather than inventing a second format.

Example, a simplified version of `src/pom/components/saucedemo/checkout-information.component.ts`:

```ts
import type { Locator, Page } from '@playwright/test';
import { BaseComponent } from '../base.component.js';

export class CheckoutInformationComponent extends BaseComponent {
  /**
   * Returns the locator helper for first Name Input Locator.
   */
  readonly firstNameInput: Locator;

  /**
   * Returns the locator helper for last Name Input Locator.
   */
  readonly lastNameInput: Locator;

  /**
   * Returns the locator helper for postal Code Input Locator.
   */
  readonly postalCodeInput: Locator;

  /**
   * Returns the locator helper for continue Button Locator.
   */
  readonly continueButton: Locator;

  constructor(page: Page) {
    super(page);
    this.firstNameInput = page.locator('[data-test="firstName"]');
    this.lastNameInput = page.locator('[data-test="lastName"]');
    this.postalCodeInput = page.locator('[data-test="postalCode"]');
    this.continueButton = page.locator('[data-test="continue"]');
  }

  /**
   * Fills first Name Input, last Name Input and postal Code Input, then clicks continue Button.
   */
  async submitDetails(firstName: string, lastName: string, postalCode: string): Promise<void> {
    await this.firstNameInput.fill(firstName);
    await this.lastNameInput.fill(lastName);
    await this.postalCodeInput.fill(postalCode);
    await this.continueButton.click();
  }
}
```

> Login is the one you never write: `src/pom/components/saucedemo/login.component.ts` owns the login
> selectors and `src/pom/pages/saucedemo/login.page.ts` is the thin wrapper every generated test reuses.
> Extend those rather than adding a second login component or page object.

## Adding the case Page Object

Once the component exists, add `src/pom/pages/saucedemo/<kebab-case-title>.page.ts`. It extends
nothing, takes a `Page`, constructs the component for each screen the flow visits, and exposes one
workflow method. This one starts on the products page, after login:

```ts
import type { Page } from '@playwright/test';
import { CartComponent } from '../../components/saucedemo/cart.component.js';
import { CheckoutInformationComponent } from '../../components/saucedemo/checkout-information.component.js';
import { InventoryComponent } from '../../components/saucedemo/inventory.component.js';

export class SubmitCheckoutInformationPage {
  private readonly inventoryComponent: InventoryComponent;
  private readonly cartComponent: CartComponent;
  private readonly checkoutInformationComponent: CheckoutInformationComponent;

  constructor(page: Page) {
    this.inventoryComponent = new InventoryComponent(page);
    this.cartComponent = new CartComponent(page);
    this.checkoutInformationComponent = new CheckoutInformationComponent(page);
  }

  /**
   * Adds a product to the cart, starts the checkout and submits the customer's details.
   */
  async submitCheckoutInformation(
    firstName: string,
    lastName: string,
    postalCode: string,
  ): Promise<void> {
    await this.inventoryComponent.dataTestAddToCartSauceLabsBackpack();
    await this.inventoryComponent.dataTestShoppingCartLink();
    await this.cartComponent.dataTestCheckout();
    await this.checkoutInformationComponent.submitDetails(firstName, lastName, postalCode);
  }
}
```

## Writing a new test

- Import `test`/`expect` from a relative path to `src/fixtures/components.fixture.js`, **never**
  directly from `@playwright/test` — the fixture file is what supplies `testBaseUrl` and
  `testCredentials`.
- **Register nothing.** The fixtures carry runtime values only; a spec constructs its case page
  object itself with `new XPage(page)`, so there is exactly one way to obtain it.
- Import the page object for the case under test. A spec that imports only `LoginPage` while
  testing something else is a defect — `LoginPage` is for the login block alone.
- Put specs under `tests/<case-slug>/<case-slug>.spec.ts` (see `tests/verify-successful-logout/`).
- **Choose the site.** `test.use({ site: 'saucedemo' })` makes `testBaseUrl` the Sauce Demo URL from
  `src/pom/sites.json`, and the `@saucedemo` tag lets `--grep @saucedemo` select the test.
- **Log in first.** Every authenticated test opens `LoginPage` and logs in before its business
  flow, using `testBaseUrl` and a `testCredentials` constant built from the exact account used to
  record the flow.

```ts
import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/saucedemo/login.page.js';
import { SubmitCheckoutInformationPage } from '../../src/pom/pages/saucedemo/submit-checkout-information.page.js';

const testCredentials = {
  username: 'standard_user',
  password: 'secret_sauce',
} as const;

test.use({ site: 'saucedemo' });

test.describe('Submit Checkout Information', () => {
  test('Submit Checkout Information @saucedemo', async ({ page, testBaseUrl }) => {
    const loginPage = new LoginPage(page);
    await loginPage.open(testBaseUrl);
    await loginPage.login(testCredentials.username, testCredentials.password);
    await loginPage.waitForDashboard();

    const submitCheckoutInformationPage = new SubmitCheckoutInformationPage(page);
    await submitCheckoutInformationPage.submitCheckoutInformation('Test', 'User', '12345');
  });
});
```

A finished test also asserts its outcome, here that the checkout overview is shown. Put that assertion
in the component and call it from the workflow.

`testCredentials` is a literal, not a placeholder: for a `flow`-recorded authenticated case it's
the `--user <profile>`'s username/password from `local.config.json`; for a case whose recorded flow
fills a login form itself, it's the exact typed value. Only fall back to destructuring the
`testCredentials` fixture (`src/fixtures/base.fixture.ts`, resolves `QA_SAUCEDEMO_USER`/`QA_SAUCEDEMO_PASSWORD`
or the `saucedemo-user` profile in `local.config.json` at run time) when neither is known.

Login selectors belong in `src/pom/components/saucedemo/login.component.ts` — a spec never
fills a username field itself, and there is never a second login component or page object.

**Unauthenticated tests** — cases that start on the login page, such as `Login with Invalid
Credentials` and `Login with locked-out User` — skip the login block entirely and are tagged `@unauthenticated`, so the
public suite stays selectable. Authenticated tests carry no tag of their own; `--grep-invert
@unauthenticated` selects them. Generate them with `--unauthenticated` (alias `--public`); see the
CLI section below. Being
unauthenticated doesn't exempt a case from the credential rule: a case like "Login" that drives the
login form itself still captures the typed username/password into its own `testCredentials`
constant, instead of the fixture.

## `@smoke` classification

**This section is the single authority on smoke tagging.** No agent, generator or template decides
it anywhere else.

`@smoke` is never automatic. Recording a flow successfully, generating a spec, or producing a test
that passes does **not** make it a smoke test — those say the test works, not that it's critical.

Apply `@smoke` only to a critical, application-wide end-to-end workflow that must be in the smoke
suite: the handful of journeys whose failure means the application is broken for everyone (log in,
core purchase/checkout path, primary create-and-save flow).

Do **not** apply it to a specific filter, a sort order, a field validation, one report's export, an
edge case or a UI detail — not even when that test is valuable, automated, recently recorded, or
part of a major module. `Verify Product Sorting Functionality` is a sorting check, not a smoke test.

**If it's unclear whether a test qualifies, leave it untagged.** An untagged test still runs in the
full suite; a wrongly tagged one dilutes the smoke suite for everybody.

Tag with Playwright's native tag option, not the test title:

```ts
test('Login with Valid Credentials @saucedemo', { tag: '@smoke' }, async ({ page }) => {
  // ...
});
```

An `@smoke` tag already on a spec was applied deliberately — preserve it. Don't strip tags in
passing, and don't add one while editing a test for some other reason.

## Recording a flow with the CLI pipeline

The scripted path — no Claude session needed. One command records and generates everything:

```bash
npm run flow -- --case "Verify Cart Badge Count" --site saucedemo
```

Perform the flow in the browser that opens, then close the window. You get a component
(`src/pom/components/saucedemo/`), its case page object (`src/pom/pages/saucedemo/`), and a spec under
`tests/<case-slug>/`.

Stages can also run separately, all keyed off the same `--case` value:

| Command           | Does                                                           |
| ----------------- | -------------------------------------------------------------- |
| `npm run record`  | Saves raw codegen output to `.automation/recordings/` **only** |
| `npm run convert` | Recording → component + page object + spec                     |
| `npm run dedup`   | Flags duplicate locators/methods; `--force` to override        |
| `npm run review`  | Review status; resumes or re-runs review agents (see below)    |

Useful flags: `--site saucedemo` (record on Sauce Demo; sites are listed in `src/pom/sites.json`, see
"Testing more than one website" in the README), `--url` (defaults to the site's URL, or `BASE_URL`
without `--site`), `--recording-path` / `--model-path` to target a
specific artifact instead of the latest, `--force` to accept reviewed dedup findings, `--overwrite`
to rebuild a case whose page object or spec was edited since it was generated, and
`--unauthenticated` (alias `--public`) for flows that must run logged out.

A line starting with `warning:` needs you to check something. The other lines (which components were
reused, where the login account comes from) are information only.

`--unauthenticated` is accepted by `record`, `convert` and `flow`. On `flow` it also skips the
headless pre-login, so no credentials are needed at all. Without it, the generated spec logs in
before the recorded flow and is tagged only with its site (`@saucedemo`); with it, the login block is
omitted and the test is also tagged `@unauthenticated`:

```bash
npm run flow -- --case "Login With Empty Fields" --site saucedemo --unauthenticated
npx playwright test --grep @unauthenticated         # public suite
npx playwright test --grep-invert @unauthenticated  # authenticated suite
npx playwright test --grep @smoke                   # smoke suite (tagged by hand — see above)
```

Notes and current limits:

- **One recording can cover several screens.** Each change of URL starts a new screen, and its locators
  go to that screen's component, for example `/cart.html` to `CartComponent`. Screen names are mapped
  in `src/pom/screens.saucedemo.json`; see "Screens are detected from the URL" in the README.
- The generated spec deliberately contains **no assertions** — just a
  `// TODO(pom-architect):` marker. The assertions the recording made live in the page object's
  workflow. The local `assertion-architect` agent checks them and never invents one: a test that
  reaches no assertion is reported as blocking (AA-001) for you to add the outcome check (see
  "Automatic agent review" below).
- The generated spec's `testCredentials` constant is built from the account that recorded it (see
  "Writing a new test"): the `--user <profile>` resolved from `local.config.json` for an
  authenticated `flow` run, or the exact value typed into a recorded login form. `convert` falls
  back to the `testCredentials` fixture — with a printed note — only when it can't determine
  which account was used (e.g. `convert` run standalone, without `flow`). A recorded password field
  that can't be paired with exactly one username/email field fails `convert` with an explanation
  instead of guessing.
- An existing method or locator is reused only when it does exactly what was recorded. A second,
  different "View" button becomes `view2()`; rename it to something that says which one it is.
- Duplicate-locator findings are structural (the same full locator chain). Two genuinely
  different fields that share an accessible name across pages will be flagged; that's a valid
  `--force` case.

## Automatic agent review (five local agents)

You never invoke the review agents yourself, and they never call a model. Each `convert`/`flow` run
reviews the case it generated with five agents written in TypeScript (`src/agents/`): rules over the
TypeScript AST, the dedup report, and the DOM evidence of a real playback. There are no Claude Code
sub-agents, no Claude CLI, and no Anthropic or OpenAI API calls.

| Order | Agent                 | Runs                                  | Rule IDs        |
| ----- | --------------------- | ------------------------------------- | --------------- |
| 1     | `import-guardian`     | after generation                      | IG-001 … IG-012 |
| 2     | `pom-architect`       | after generation                      | PA-001 … PA-010 |
| 3     | `dedup-guardian`      | after generation (after `npm run dedup`) | DG-001 … DG-007 |
| 4     | `assertion-architect` | after generation                      | AA-001 … AA-011 |
| 5     | `locator-healer`      | during the playback of the new spec   | LH-001 … LH-005 |

Each agent's rules, with what it fixes and what it only reports, are in the "Execution" section of
its `.claude/agents/<name>.md`.

**How a review runs** (`src/agents/run-local-review.ts`):

1. **Dedup.** `npm run dedup` writes the case's dedup report.
2. **Analysis, in parallel.** The four static agents read the same snapshot of the files at the same
   time. Analysis is read-only.
3. **Fixes, one agent at a time,** in the order above. Each agent re-reads the files if an earlier
   agent changed them, so fixes never collide. A fix is applied only when it is safe and mechanical,
   for example merging duplicate imports or turning `expect(await l.isVisible()).toBe(true)` into
   `await expect(l).toBeVisible()`. Anything that needs judgement stays an open finding. Each batch of
   fixes is checked before it is kept:
   - The files it edits are locked (`.automation/locks/`), so no other process edits them meanwhile.
   - The edit is re-parsed. It is formatted with Prettier only if the file was Prettier-clean before.
   - The whole project is type-checked. If the fix introduces a new error, the batch is rolled back
     and its findings stay open with the reason.

   import-guardian then re-checks the imports of every file the later agents edited. dedup-guardian's
   fixes are verified by running `npm run dedup` again.
4. **Playback.** The new spec runs once in Chromium with the runtime locator healer, after the fixes,
   so it tests the files as the agents left them. locator-healer turns the healing report into its
   result (see [Self-healing locators](#self-healing-locators)). If it wrote a repair into a POM file,
   the spec is played back once more to confirm, without healing.
5. **Summary.** Every stage is saved in `.automation/reviews/<case-slug>.review.json`, and the summary
   is printed.

The command waits for the playback (about as long as one spec run) so that it can print the full
summary. `QA_REVIEW_MODE=background` hands the playback to a detached worker instead: the static
agents still run and print first, and `npm run review -- --status` shows the playback when it is done.

**Example**, from the review of this project's `Login with locked-out User` test (the individual
finding lines under each agent are left out here):

```text
========== TEST AUTOMATION AGENTS SUMMARY ==========

Case: Login with locked-out User

[import-guardian] Completed (PASS)
Findings: 0
Fixed: 0
Blocking: 0
Duration: 408ms
Execution: Local

[pom-architect] Completed (WARNING)
Findings: 3
Fixed: 0
Blocking: 0
Duration: 394ms
Execution: Local

[dedup-guardian] Completed (PASS)
Findings: 14
Fixed: 0
Blocking: 0
Duration: 292ms
Execution: Local

[assertion-architect] Completed (PASS)
Findings: 4
Fixed: 0
Blocking: 0
Duration: 36ms
Execution: Local

[locator-healer] NOT TRIGGERED
Reason: No locator failure detected.

============== FINAL SUMMARY ==============

Agents completed: 4/4
Agents not triggered: 1
Total findings: 21
Issues fixed: 0
Blocking issues: 0
Files modified by agents: none

Execution mode: LOCAL
External AI/API calls: NONE

============================================
```

"Agents completed" counts only the agents that were required and ran, including any that failed.
`NOT TRIGGERED` (locator-healer, when no locator failed) and `NOT RUN` agents are listed with their
reason and are not counted. `External AI/API calls: NONE` is worked out from the stages themselves, not
printed as a fixed line.

| Status in the summary | Meaning                                                                 |
| --------------------- | ----------------------------------------------------------------------- |
| `Completed (PASS)`    | Ran; nothing open, or only info                                         |
| `Completed (WARNING)` | Ran; open warnings, nothing blocking                                    |
| `Completed (BLOCKED)` | Ran; at least one blocking finding is open                              |
| `Completed (HEALED)`, `(NEEDS_MANUAL_REVIEW)`, `(FAILED)` | locator-healer's result (see Self-healing locators) |
| `FAILED`              | The agent itself could not finish (for example, the playback could not start). The reason is shown |
| `NOT TRIGGERED`       | Not needed this time (locator-healer with no locator failure)           |
| `NOT RUN`             | Not required for this run, for example the static agents after a plain test run, or locator-healer with `QA_LOCATOR_HEALER=off` |
| `QUEUED`              | Owed and not started yet (the background playback)                      |

```bash
npm run review --status                                 # every case (npm's spelling of the flag)
npm run review -- --status                              # the same
npm run review -- --status --case "Verify Successful Logout"   # one case, with the full summary
npm run review -- --case "Verify Successful Logout" --wait     # re-run what failed or never finished, and wait
npm run review -- --case "Verify Successful Logout"            # the same; with QA_REVIEW_MODE=background the playback runs in the worker
```

`--status` is read-only. It reads the review files and prints them. It runs no agent, starts no
process, writes no file and makes no network request.

**No duplicate runs.** A review belongs to one process at a time (the `runner` in its file). A second
command for the same case reports who is running it and stops. A version that has been reviewed is not
reviewed again: a second run prints "Nothing new to review" with the last result. If a case is
regenerated while its review runs, the old results are discarded and the new version is reviewed.

**Running tests at the same time.** A Playwright run of the browser projects holds a run lock
(`.automation/locks/playwright-run.<pid>.lock`) from start to end. The agents wait for it, by default
up to 2 minutes (`QA_REVIEW_LOCK_WAIT_SECONDS`), before they edit any file. If it is still running
after that, the fixes are not applied and are listed as deferred. The runtime healer, in turn, does not
write a repair into a file that an agent has locked.

**Reliability.** The review file is the queue. In background mode only one worker runs at a time
(`.automation/reviews/.worker.lock`). If the worker dies, the next pipeline command (or
`npm run review -- --case ...`) resumes the case. A stage that was interrupted on its last allowed
attempt (`QA_REVIEW_MAX_ATTEMPTS`, default 2) is marked `FAILED` with the reason, so it is never
retried forever.

| Variable                          | Effect                                                                       |
| --------------------------------- | ---------------------------------------------------------------------------- |
| `QA_AUTO_REVIEW=off`              | Skip the review for this run                                                 |
| `QA_REVIEW_MODE=background`       | Run the playback in the background worker instead of waiting for it          |
| `QA_REVIEW_MAX_ATTEMPTS`          | Attempts per stage, 1-5 (default 2), when its process died mid-run           |
| `QA_REVIEW_LOCK_WAIT_SECONDS`     | How long fixes wait for a running Playwright run or a locked file (default 120) |
| `QA_LOCATOR_HEALER_AGENT=off`     | Do not record the locator-healer stage (the runtime healer still heals)      |

The settings of the former AI review are ignored, and if one is still set the command says so:
`QA_REVIEW_MODEL`, `QA_DEDUP_GUARDIAN_MODEL`, `QA_ASSERTION_ARCHITECT_MODEL`,
`QA_LOCATOR_HEALER_MODEL`, `QA_REVIEW_EFFORT`, `QA_REVIEW_MAX_BUDGET_USD`,
`QA_REVIEW_TIMEOUT_MINUTES`, `QA_DEDUP_GUARDIAN_AI` and `QA_CLAUDE_PATH`.

For troubleshooting:

- `.automation/reviews/worker.log` shows what the background worker did.
- `dedup-acknowledged.json` lists duplicates that an earlier review judged acceptable. They are
  reported as such and not raised again until their code changes.

The agents edit the generated page object, component or spec, so re-recording a reviewed case stops
until you add `--overwrite` (which discards their edits to its page object and spec).

## Self-healing locators

When an action on a POM locator fails because the locator no longer finds its element (an id was
renamed, a class restyled, a label changed, or a duplicate element appeared), the healer looks for the
intended element in the live page, verifies a replacement locator, retries the action once if that is
safe, and writes the repair to the one locator line in the component. It runs inside every Playwright
run through an automatic fixture in `src/fixtures/base.fixture.ts`. It is local and deterministic:
**no AI and no API key**.

**What it heals.** It heals only failures of actions (`click`, `fill`, `press`, `check`, `selectOption`,
`hover` and so on) called inside `src/pom`, where the locator matches no element or more than one
element. It does not heal:

- a server error (4xx/5xx), a failed page load, a crashed page or a page that is still loading;
- a redirect to the sign-in page;
- a page of another website than the one the component belongs to (`src/pom/sites.json`), which usually
  means the spec uses the wrong page object;
- an element that exists but is disabled, hidden, not editable or covered by an overlay;
- a failed `expect` assertion. For an assertion whose locator finds nothing, the report suggests a
  replacement but never applies it.

Those failures are reported as `NOT_LOCATOR` and the test fails with Playwright's original error.

**How a replacement is chosen.** The healer prefers `getByRole`, then `getByLabel`, `getByPlaceholder`,
`getByTestId`, `getByText`, `getByAltText`/`getByTitle`, stable CSS, and attribute-only XPath last.
Where no locator is unique on its own, it scopes the locator to its card or section by that section's
heading. It never uses `.first()`, `.last()` or `.nth()`. A replacement is accepted only when:

- it matches exactly one element;
- that element is the one the healer identified;
- the element can take the action;
- it clearly wins over the next candidate.

Otherwise the result is `AMBIGUOUS` or `UNRESOLVED` and nothing changes.

**Safe retry.** The healer first waits for the element (up to 10 seconds), then runs the action once with
its full timeout. The action is retried only if Playwright never performed it, so a payment or delete step
cannot run twice. After the retry the healer confirms the effect it can observe, for example the
filled value. If the retry fails, the original error is thrown unchanged.

**Writing the repair.** Repairs are written after all tests finish. Each repair goes through these
steps:

1. The original is backed up to `.automation/locator-healer/backups/`.
2. Only that one `this.<name> = …` line is replaced.
3. The change is checked with `tsc`.
4. If the check fails, the backup is restored.

A repair is not written (`CONFLICT`) when the file changed during the run, or when two tests healed the
same locator differently. It is not written (`DEDUP`) when the new locator already exists in another
component. It is deferred (`PENDING`) while a review agent is working on that file.

| `QA_LOCATOR_HEALER` | Behaviour                                                           |
| ------------------- | ------------------------------------------------------------------- |
| `on` (default)      | Heal and write the repair to the POM (report only when `CI` is set) |
| `report`            | Heal for this run only, never write files                           |
| `off`               | No healing; Playwright behaves exactly as before                    |

**Reports.** After every run the healer writes `.automation/locator-healer/reports/latest.md` and
`latest.json`, plus one copy per run, and appends each repair to `history.jsonl`. Each failing test also
gets a `locator-healer.md` attachment in the HTML report. `npm run heal -- --report` prints the latest
report. A run with no heal events writes no new report.

A `--reporter` option on the command line replaces the reporters in `playwright.config.ts`, and that
turns off writing repairs, reports and fingerprints. Healing during the run still works. Add the
healer reporter back when you need it, for example
`--reporter=line,./src/reporters/locator-healer.reporter.ts`. `npm run heal` always includes it.

**In the recording pipeline.** The review plays the new spec back once in Chromium with the healer on,
after the static agents (step 4 of the review above), and records the result in the review file
(`heal`). `npm run heal -- --case "<case>"` does the same on demand and records the locator-healer
stage. `npm run heal -- --spec <path>` runs any spec the same way, without a review file.

**The `locator-healer` agent** is local code (`src/agents/locator-healer.ts`). It reads the healing
report and never guesses:

| Engine result                                            | Agent result                                                     |
| -------------------------------------------------------- | ---------------------------------------------------------------- |
| `HEALED`, written to the POM                             | Fixed (LH-001). In the pipeline, the spec is played back again to confirm |
| Healed, but not written (`PENDING`, `CONFLICT`, `ROLLED_BACK`) | Warning (LH-002)                                           |
| `AMBIGUOUS`, `SUGGESTED`, `RETRY_SKIPPED_UNSAFE`          | **NEEDS_MANUAL_REVIEW** (LH-003), blocking, with the ranked candidates |
| `UNRESOLVED`, `RETRY_FAILED`                             | **FAILED** (LH-004), blocking                                     |
| Not a locator problem                                    | Info (LH-005)                                                    |
| No locator failure                                       | `NOT TRIGGERED`                                                  |

Its outcome is `HEALED`, `NEEDS_MANUAL_REVIEW` or `FAILED`. Nothing the engine could not verify as a
unique, actionable match is written. Unrelated POM files are never touched.

**After an ordinary local test run** (`npm test`, `npx playwright test …`) that hit a locator failure,
the reporter runs the same stage in-process when the run ends. It writes
`.automation/reviews/locator-healer.review.json` and prints the summary, with the four static agents
shown as `NOT RUN` (no generation in a plain test run). If it wrote a repair, the summary gives the
command to run the spec again. It does not run on CI, with `QA_LOCATOR_HEALER=report` or `off`, with
`QA_AUTO_REVIEW=off`, or for the review's own playback (which the review assesses itself).

| Setting                       | Effect                                                         |
| ----------------------------- | -------------------------------------------------------------- |
| `QA_LOCATOR_HEALER_AGENT=off` | Do not record the stage; the runtime healer still heals         |

A locator left as NEEDS_MANUAL_REVIEW or FAILED needs a person. The healing report lists the candidates
and the evidence. `.claude/agents/locator-healer.md` describes how to repair one by hand, and a Claude
Code session can follow it if you ask; the pipeline never does.

## Recording a flow with the pom-architect agent

For a new flow, prefer the `pom-architect` agent (`.claude/agents/pom-architect.md`) over writing
selectors by hand:

1. Give Claude the test case name (e.g. `--case "Verify Cart Badge Count"`) and the site (`--site saucedemo`).
2. It runs `npm run record -- --case "..." --site saucedemo` — you perform the flow in the browser that opens, then
   close the window to finish recording.
3. Claude reads the recording, reuses or scaffolds a component, groups the raw actions into
   intent-named methods, writes the case page object that drives it, and writes a spec.

The agent authors the POM itself with judgment, rather than running the deterministic `convert`
stage — use it when you want maintainable output. Use `npm run flow` for the mechanical pipeline,
or `npm run codegen -- <url>` if you just want to eyeball selectors and adapt them by hand.

## Running and debugging tests

| Command | Purpose |
| --- | --- |
| `npm test` | Run everything headless, all browsers |
| `npm run test:chromium` | Run everything in Chromium only (faster) |
| `npm run test:headed` | Run with a visible browser |
| `npm run test:debug` | Run with the Playwright Inspector (step through) |
| `npx playwright test tests/verify-successful-logout/verify-successful-logout.spec.ts` | Run one file |
| `npx playwright test -g "Verify Successful Logout"` | Run tests matching a name |
| `npx playwright test --grep @saucedemo` | Run every Sauce Demo test |
| `npx playwright show-trace <trace.zip>` | Open the trace viewer for a failed run |
| `npm run report` | Open the last HTML report |

## Linting and formatting

- `npm run lint` / `npm run lint:fix` — ESLint, with `eslint-plugin-playwright` rules scoped to
  `tests/**/*.ts` (via `eslint.config.js`).
- `npm run format` / `npm run format:check` — Prettier over the whole repo.

## Environment configuration

- **Sauce Demo needs no `.env`.** Its URL and account profile are in `src/pom/sites.json`. To run the
  tests against another copy of the site, set `QA_SAUCEDEMO_BASE_URL`; `testBaseUrl` then uses it. Page
  objects that open the login page themselves keep the recorded URL.
- **Accounts for recording** go in `local.config.json`: copy `local.config.example.json` and fill in the
  `saucedemo-user` profile. The file is gitignored.
- `BASE_URL` applies only to the default site, which has no page objects in this project. It is read by
  `playwright.config.ts` and `src/utils/env.ts`, and defaults to `https://playwright.dev`.
- To add another website, see "Testing more than one website" in the README.

## CI

`.github/workflows/playwright.yml` runs `npm ci`, installs browsers, and runs `npx playwright
test` on every push/PR to `main`. The HTML report is uploaded as a build artifact
(`playwright-report`) — download it from the workflow run to inspect a failure.

## Troubleshooting

- **"Executable doesn't exist" / browser errors** — run `npx playwright install --with-deps`.
- **An import not resolving** — this repo uses plain relative imports (no path aliases). Every
  import must be a relative path ending `.js` (never a bare specifier, never a literal `.ts`
  extension — the source file is `.ts`, but `.js` is what resolves to it under this project's
  `moduleResolution: "bundler"` setting). A missing or wrong-depth `../` is the usual cause.

## Conventions checklist

- [ ] Component extends `BaseComponent` and holds the locators
- [ ] Component imports **no** page object (grep it for `../pages/`)
- [ ] Case page object extends nothing, holds no locators, imports its component
- [ ] Locators are readonly properties, built in the constructor from the `page` parameter
- [ ] Every locator and method has its JSDoc block (locators use the fixed
      `Returns the locator helper for … Locator.` sentence)
- [ ] Locator priority: role > label > placeholder > text > test id
- [ ] Methods are named for intent, not raw actions
- [ ] Test imports `test`/`expect` from a relative path to `src/fixtures/components.fixture.js`
- [ ] No raw locators or `.click()`/`.fill()` calls inside the spec body
- [ ] Nothing registered in either fixture — the spec constructs its page object itself
