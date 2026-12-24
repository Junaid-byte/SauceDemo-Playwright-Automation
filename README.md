# QA Automation Framework

Playwright + TypeScript test automation framework using the Page Object Model (POM), with a
Claude Code skill that turns recorded browser flows into page objects and tests.

> This is the quick-start. For step-by-step recipes (adding a component and page object, writing
> a test, debugging, CI, troubleshooting), see [PLAYBOOK.md](./PLAYBOOK.md).

## Structure

```
src/
  pom/components/  Component classes (extend BaseComponent) — the locators live here
  pom/pages/       Page Object classes — one per case, orchestrate components
  fixtures/        Playwright `test` extended with runtime values (baseUrl, credentials)
  core/            The record -> convert -> dedup generator pipeline, and the review queue
  agents/          The five review agents (local TypeScript, no AI) and their orchestrator
  healer/          The runtime self-healing locator engine
  utils/           Shared helpers (env config, etc.)
tests/           Specs, grouped by case
.claude/agents/  The agents' rule books (pom-architect.md also guides a manual Claude Code recording)
```

The imports run one way only:

```text
tests/<slug>/<slug>.spec.ts  →  src/pom/pages/<slug>.page.ts  →  src/pom/components/<slug>.component.ts
```

A component never imports a page object.

## Getting started

```bash
npm install
npx playwright install --with-deps
cp .env.example .env   # adjust BASE_URL if needed
cp local.config.example.json local.config.json   # fill in your environments/users
npm test
```

## Scripts

| Script                | Description                                |
| --------------------- | ------------------------------------------ |
| `npm test`            | Run all tests headless across all browsers |
| `npm run test:headed` | Run tests with a visible browser           |
| `npm run test:debug`  | Run tests with the Playwright Inspector    |
| `npm run codegen`     | Launch Playwright Codegen manually         |
| `npm run report`      | Open the last HTML test report             |
| `npm run lint`        | Lint the project                           |
| `npm run format`      | Format the project with Prettier           |
| `npm run flow`        | Record a flow **and** generate POM + spec  |
| `npm run record`      | Record a flow only (saves raw recording)   |
| `npm run convert`     | Turn a saved recording into POM + spec     |
| `npm run dedup`       | Check generated POM for duplicate locators |
| `npm run heal`        | Run a spec with the locator healer         |
| `npm run flaky`       | Detect, classify and verify flaky tests    |

## Record-to-POM pipeline

To record a browser flow and get Page Objects, a case component, fixture wiring and a spec
generated automatically, use one command:

```bash
npm run flow -- --case "Sign Up User Flow" --url "https://example.com/register"
```

A browser opens — perform the flow, then **close the browser window** to finish. The pipeline
then writes:

| Output           | Location                                                               |
| ---------------- | ---------------------------------------------------------------------- |
| Screen component | `src/pom/components/<screen>.component.ts` (class `<Screen>Component`) |
| Case page object | `src/pom/pages/<kebab-name>.page.ts` (class `<Name>Page`)              |
| Spec             | `tests/<case-slug>/<case-slug>.spec.ts`                                |
| Raw recording    | `.automation/recordings/`                                              |

`--url` is optional (defaults to `BASE_URL`). Add `--force` to proceed past duplicate-locator
findings you've reviewed.

**Automatic review.** The generated code is then reviewed by five local agents: `import-guardian`,
`pom-architect`, `dedup-guardian` and `assertion-architect` check the files and apply only safe fixes,
then the new spec is played back once with the self-healing `locator-healer`. They are TypeScript in
`src/agents/` (AST rules, the dedup report and the playback's DOM evidence) and call no model or API,
so a review costs nothing. The command prints a summary of every agent's result, and the results are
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
| `--url`             | no       | Recording start URL. Defaults to `BASE_URL` / the resolved env.                                                                                                                                                     |
| `--env`             | no       | Environment name. Defaults to `defaults.env` in `local.config.json`.                                                                                                                                                |
| `--site`            | no       | Website from `src/pom/sites.json`, e.g. `eventhub`. Defaults to the site `--url` is on, or the default site.                                                                                                        |
| `--user`            | no       | User profile from `local.config.json`. Defaults to `defaults.user`.                                                                                                                                                 |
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
npm run flow -- --case "Verify Financial Refund Report Exports to CSV & Excel" --user admin
npm run flow -- --case "Verify Financial Refund Report Exports to CSV & Excel" --user qa-testuser
npm run flow -- --case "Verify Financial Refund Report Exports to CSV & Excel"   # uses defaults.user
```

The selected user's credentials are passed to the existing `LoginPage` login flow
(`src/pom/pages/login.page.ts`) once per `(environment, user)` pair, headlessly, before codegen
opens — the resulting Playwright `storageState` is cached under `.auth/<env>.<user>.json` and
reused on later runs, so a fresh login only happens the first time or after that file is deleted.
Because the session is already authenticated when the recording browser opens, login is never
part of what gets recorded — delete the matching file under `.auth/` to force a fresh login for
that user/environment. The password itself is still handed to `convert`, which writes it into the
generated spec's `testCredentials` constant (see "Login is automatic in every generated test"
below) — it's never printed to the console or logged.

### Login is automatic in every generated test

That cached `storageState` authenticates the _recording_. The generated _test_ authenticates itself
at run time: every spec `convert` writes opens `LoginPage` and logs in before running the recorded
flow, so a generated test is runnable with `npx playwright test` on its own.

```ts
import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/login.page.js';
import { UserViewsProductPage } from '../../src/pom/pages/user-views-product.page.js';

const testCredentials = {
  username: 'mary@yopmail.com',
  password: 'User@123',
} as const;

test.describe('User Views Product', () => {
  test('User Views Product', async ({ page, testBaseUrl }) => {
    const loginPage = new LoginPage(page);
    await loginPage.open(testBaseUrl);
    await loginPage.login(testCredentials.username, testCredentials.password);

    const userViewsProductPage = new UserViewsProductPage(page);
    await userViewsProductPage.userViewsProduct();
  });
});
```

- Login selectors stay in `src/pom/components/login.component.ts` (with `LoginPage` as the thin
  wrapper specs use) — never in a spec, and never duplicated into a second login component.
- `testBaseUrl` is a fixture resolving `BASE_URL` → `local.config.json` → `use.baseURL`, mirroring
  how the recorder picks its environment.
- **`testCredentials` is a literal built from the exact account used to record the flow** — not a
  placeholder, and not silently swapped for a different configured account. For an authenticated
  case recorded via `npm run flow -- --user <profile>`, that's the profile's username/password from
  `local.config.json`. For a case whose recorded flow fills a login form itself (e.g. a "login and
  get logged out" case), it's the exact value typed into the Email/Password fields. If a recorded
  password-shaped field can't be paired with exactly one username/email field, `convert` fails with
  an explanation instead of guessing. A confirm/repeat-password box is not a second candidate: typed
  with the same value it reuses `testCredentials.password`, typed with a different value (a
  "passwords do not match" case) it keeps its recorded literal. When neither source is known (e.g.
  `convert` run standalone, without going through `flow`), the spec falls back to destructuring the
  `testCredentials` fixture (`src/fixtures/base.fixture.ts`, resolves `QA_USER`/`QA_PASSWORD` or
  `local.config.json` at run time) and `convert` prints a note saying so.
- Flows that must run logged out — login validation, forgot password, sign up, public pages — are
  generated with `--unauthenticated` (alias `--public`) and tagged `@unauthenticated`; authenticated
  specs are generated untagged, and `--grep-invert @unauthenticated` selects them. `@smoke` is never
  applied automatically — see PLAYBOOK.md's "`@smoke` classification" section.

The three stages can also be run individually — `npm run record`, then `npm run convert`, then
`npm run dedup`, all taking the same `--case "..."` value. `record` on its own only saves the raw
recording; it's `convert` that generates the page/component/spec files.

### Screens are detected from the URL behind each action

Playwright Codegen writes no line for a navigation caused by a click, so a recording on its own
cannot show where one screen ends and the next begins. `record` and `flow` therefore run the
recorder in-process and note the URL each action was performed on. When the recording ends, every
change of screen is written into it as a plain Playwright statement:

```ts
await page.getByRole('button', { name: 'Checkout❯' }).click();
await page.waitForURL('https://rahulshettyacademy.com/client/#/dashboard/order?prop=…');
```

`convert` starts a new screen at each `page.goto(...)`, `page.waitForURL('<url>')` or
`expect(page).toHaveURL('<url>')` with a string URL, and routes each screen to its own component:
a click on Cart sends the cart's locators to `CartComponent`, not to the dashboard's component. A
recording without these lines, such as one made before this existed, converts as a single screen;
add the lines by hand after each click that changes screen to split it.

- **Screen names** come from the URL (`#/dashboard/cart` → `CartComponent`). Query strings and ids
  are ignored. When the URL segment isn't what the team calls the screen, map it in
  `src/pom/screens.json`: `{ "order": "Checkout", "thanks": "OrderConfirmation" }`.
- **Fallback.** If the installed Playwright has no in-process recorder hook, recording falls back
  to `playwright codegen` with a warning, and the recording has no screen lines. Set
  `QA_RECORDER=codegen` to use codegen on purpose.
- **Concurrency.** `convert` takes the same per-file locks as the review agents
  (`.automation/locks/`), so it never writes a component while a background review is fixing it.

## Testing more than one website

The original application is the default site. Every other website is an entry in
`src/pom/sites.json` and keeps its files in folders of its own, so a `/cart` screen on one site is
never merged into another site's `CartComponent`:

| What         | Default site              | `eventhub`                                   |
| ------------ | ------------------------- | -------------------------------------------- |
| Page objects | `src/pom/pages/`          | `src/pom/pages/eventhub/`                    |
| Components   | `src/pom/components/`     | `src/pom/components/eventhub/`               |
| Screen names | `src/pom/screens.json`    | `src/pom/screens.eventhub.json` (optional)   |
| Base URL     | `BASE_URL` / local config | `src/pom/sites.json`, `QA_EVENTHUB_BASE_URL` |
| Account      | `defaults.user`           | the `eventhub` profile in local config       |

Add an account for the site under `users` in `local.config.json`:

```json
"eventhub": { "username": "you@example.com", "password": "..." }
```

Then record and run:

```bash
npm run flow -- --case "User Books An Event" --site eventhub
npx playwright test --grep @eventhub --project=chromium
```

`--url` with an address on the site selects it too. Generated specs are tagged with the site's name and
carry `test.use({ site: 'eventhub' })`, so `npm test` runs all sites together. Specs of every site share
`tests/`, so give each case a title of its own. When a spec uses the `testCredentials` fixture instead of
a recorded account, `QA_EVENTHUB_USER` and `QA_EVENTHUB_PASSWORD` override the profile.

**Adding another site:** add it to `src/pom/sites.json`, then write its login as
`src/pom/components/<site>/login.component.ts` and `src/pom/pages/<site>/login.page.ts`. Copy the
`eventhub` pair; `LoginPage` must have `open()`, `login()` and `waitForDashboard()`. A site recorded only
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
writes the repair to that one locator line in the component. It is local and deterministic: no AI and
no API cost. It doesn't heal server errors, failed page loads, login redirects, disabled or covered
controls, or failed assertions; those fail as before. Set `QA_LOCATOR_HEALER=off` to disable it, or
`report` to heal without writing files. On CI it reports and never writes. Reports go to
`.automation/locator-healer/reports/latest.md`.

After a run with a locator failure, the local `locator-healer` agent reports each one: HEALED (the
repair was verified and written), NEEDS_MANUAL_REVIEW (several candidates, so nothing was changed) or
FAILED (no element could be verified). It never guesses, and it uses no AI. The result is printed and
saved in `.automation/reviews/`. See the PLAYBOOK's "Self-healing locators" section.

## Flaky tests

Every browser test run records its results locally in `.automation/flaky/history.jsonl`. When a test
fails locally but passed before on the same code, the run ends with a hint to confirm it with
`npm run flaky -- --spec <spec>`.

| Command                                   | What it does                                           |
| ----------------------------------------- | ------------------------------------------------------ |
| `npm run flaky`                           | Classifies the recorded results                        |
| `npm run flaky -- --spec <path>`          | Repeats one spec under controlled conditions           |
| `npm run flaky -- --verify --spec <path>` | Checks a fix with repeated runs and the affected specs |

`npm run flaky -- --spec <path>` tells real flakiness apart from consistent failures and environment
problems, names the likely root cause (timing, shared state, test data) and lists the other affected
tests. It never calls an AI.

**After a recording it starts by itself.** Once `npm run flow` (or `npm run convert`) has generated the
test and the review has finished, the new test goes through `npm run flaky -- --case "<case>"`
automatically: about 10 runs in Chromium, or 5 for a test that changes server data. It runs once per
recording, and never when the recording fails, is cancelled or has no steps. If the check itself fails,
the test is kept and the command still succeeds. `QA_FLAKY_AUTO=off` turns it off.

Fixes come from the `flaky-healer` agent (`.claude/agents/flaky-healer.md`), which runs only when you
ask Claude Code for it. See the PLAYBOOK's "Flaky tests" section.

## Recording new flows

Use the `pom-architect` agent (in `.claude/agents/`) to record a flow with Playwright Codegen and
have it converted into a component + page object + test automatically, or run
`npm run codegen -- <url>` to record manually and adapt the output by hand.

## CI

`.github/workflows/playwright.yml` runs the suite on every push/PR to `main` and uploads the
HTML report as a build artifact.
