# Playbook

The contributor how-to guide for this framework. `README.md` is the quick-start; this is where
you come for the actual recipes — adding a component and its page object, writing a test,
recording a flow, debugging, and troubleshooting.

## The dependency direction (read this first)

Every case is three files, and the imports run one way only:

```text
tests/<slug>/<slug>.spec.ts   →   src/pom/pages/<slug>.page.ts   →   src/pom/components/<slug>.component.ts
```

- The **component** holds one screen's locators and intent-named methods, is named after that
  screen, and is shared by every case that drives it. It extends `BaseComponent` and **never
  imports a page object**.
- The **page object** holds no locators. It extends nothing, constructs the component(s) for the
  screens its flow visits, and exposes one workflow method per case.
- The **spec** imports and constructs its case page object — plus `LoginPage` when it needs the
  login block, and nothing else from `src/pom/`.

## Adding a new Component

1. Create a class under `src/pom/components/` that extends `BaseComponent`
   (`src/pom/components/base.component.ts`).
2. Declare locators as readonly `Locator` properties, built once in the constructor.
3. Name public methods for **user intent**, not raw actions — a test should never call
   `.click()`/`.fill()` directly on a locator it owns.
4. Locator priority (matches what Playwright Codegen itself prefers): `getByRole` >
   `getByLabel` > `getByPlaceholder` > `getByText` > `getByTestId`. Avoid CSS/XPath unless
   there's genuinely no better option.
5. Give every locator and every method a JSDoc block. Locators take the fixed sentence
   `Returns the locator helper for <words> Locator.`, where `<words>` is the property name split on
   camelCase boundaries with each word's original casing kept (`saveButton` → `save Button`).
   Methods describe what they actually do, not their own name. `src/core/doc-comments.ts` is what
   the generator uses to produce these — reuse it rather than inventing a second format.

Example, following the pattern in `src/pom/components/playwright-home.component.ts`:

```ts
import type { Locator, Page } from '@playwright/test';
import { BaseComponent } from './base.component.js';

export class ProfileComponent extends BaseComponent {
  /**
   * Returns the locator helper for display Name Input Locator.
   */
  readonly displayNameInput: Locator;

  /**
   * Returns the locator helper for timezone Select Locator.
   */
  readonly timezoneSelect: Locator;

  /**
   * Returns the locator helper for save Button Locator.
   */
  readonly saveButton: Locator;

  constructor(page: Page) {
    super(page);
    this.displayNameInput = page.getByLabel('Display name');
    this.timezoneSelect = page.getByLabel('Timezone');
    this.saveButton = page.getByRole('button', { name: 'Save changes' });
  }

  /**
   * Fills display Name Input, selects an option in timezone Select, then clicks save Button.
   */
  async updateProfile(displayName: string, timezone: string): Promise<void> {
    await this.displayNameInput.fill(displayName);
    await this.timezoneSelect.selectOption(timezone);
    await this.saveButton.click();
  }
}
```

> Login is the one you never write: `src/pom/components/login.component.ts` owns the login
> selectors and `src/pom/pages/login.page.ts` is the thin wrapper every generated test reuses.
> Extend those rather than adding a second login component or page object.

## Adding the case Page Object

Once the component exists, add `src/pom/pages/<kebab-case-title>.page.ts`. It extends nothing,
takes a `Page`, constructs the component, and exposes one workflow method:

```ts
import type { Page } from '@playwright/test';
import { ProfileComponent } from '../components/profile.component.js';

export class ProfilePage {
  private readonly profileComponent: ProfileComponent;

  constructor(page: Page) {
    this.profileComponent = new ProfileComponent(page);
  }

  /**
   * Runs the recorded "Profile" workflow end to end against ProfileComponent.
   */
  async profile(displayName: string, timezone: string): Promise<void> {
    await this.profileComponent.open();
    await this.profileComponent.updateProfile(displayName, timezone);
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
- Put specs under `tests/<case-slug>/<case-slug>.spec.ts` (see `tests/example/`).
- **Log in first.** Every authenticated test opens `LoginPage` and logs in before its business
  flow, using `testBaseUrl` and a `testCredentials` constant built from the exact account used to
  record the flow.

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

`testCredentials` is a literal, not a placeholder: for a `flow`-recorded authenticated case it's
the `--user <profile>`'s username/password from `local.config.json`; for a case whose recorded flow
fills a login form itself, it's the exact typed value. Only fall back to destructuring the
`testCredentials` fixture (`src/fixtures/base.fixture.ts`, resolves `QA_USER`/`QA_PASSWORD` or
`local.config.json` at run time) when neither is known.

Login selectors live in `src/pom/components/login.component.ts` and nowhere else — a spec never
fills a username field itself, and there is never a second login component or page object.

**Unauthenticated tests** — login page validation, forgot password, sign up, public registration,
a public landing page — skip the login block entirely and are tagged `@unauthenticated`, so the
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
part of a major module. `User Filters Price Range of Products` is a product-filtering workflow, not
a smoke test.

**If it's unclear whether a test qualifies, leave it untagged.** An untagged test still runs in the
full suite; a wrongly tagged one dilutes the smoke suite for everybody.

Tag with Playwright's native tag option, not the test title:

```ts
test('User can log in successfully', { tag: '@smoke' }, async ({ page }) => {
  // ...
});
```

An `@smoke` tag already on a spec was applied deliberately — preserve it. Don't strip tags in
passing, and don't add one while editing a test for some other reason.

## Recording a flow with the CLI pipeline

The scripted path — no Claude session needed. One command records and generates everything:

```bash
npm run flow -- --case "Sign Up User Flow" --url "https://example.com/register"
```

Perform the flow in the browser that opens, then close the window. You get a component
(`src/pom/components/`), its case page object (`src/pom/pages/`), and a spec
under `tests/<case-slug>/`.

Stages can also run separately, all keyed off the same `--case` value:

| Command           | Does                                                           |
| ----------------- | -------------------------------------------------------------- |
| `npm run record`  | Saves raw codegen output to `.automation/recordings/` **only** |
| `npm run convert` | Recording → component + page object + spec                     |
| `npm run dedup`   | Flags duplicate locators/methods; `--force` to override        |
| `npm run review`  | Review status; resumes or re-runs review agents (see below)    |

Useful flags: `--site <name>` (record another website from `src/pom/sites.json`; see "Testing more
than one website" in the README), `--url` (defaults to `BASE_URL`), `--recording-path` / `--model-path` to target a
specific artifact instead of the latest, `--force` to accept reviewed dedup findings, `--overwrite`
to rebuild a case whose page object or spec was edited since it was generated, and
`--unauthenticated` (alias `--public`) for flows that must run logged out.

A line starting with `warning:` needs you to check something. The other lines (which components were
reused, where the login account comes from) are information only.

`--unauthenticated` is accepted by `record`, `convert` and `flow`. On `flow` it also skips the
headless pre-login, so no credentials are needed at all. Without it, the generated spec logs in
before the recorded flow and is generated **untagged**; with it, the login block is omitted and the
test is tagged `@unauthenticated`:

```bash
npm run flow -- --case "Forgot Password" --unauthenticated
npx playwright test --grep @unauthenticated         # public suite
npx playwright test --grep-invert @unauthenticated  # authenticated suite
npx playwright test --grep @smoke                   # smoke suite (tagged by hand — see above)
```

Notes and current limits:

- **Record one page per recording, starting at that page's URL.** Navigation methods are split
  at `page.goto()` calls, so clicking an in-app link mid-recording (SPA route change, no reload)
  keeps everything in that case's one component.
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
sub-agents, no Claude CLI, no Anthropic or OpenAI API, and no other paid service. A review costs no
tokens.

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

**Example**, from a real `convert` run in a copy of this project (Test Case 7's recording; the
individual finding lines under each agent are left out here):

```text
========== TEST AUTOMATION AGENTS SUMMARY ==========

Case: Local Agents Smoke Three

[import-guardian] Completed (PASS)
Findings: 0
Fixed: 0
Blocking: 0
Duration: 405ms
Execution: Local

[pom-architect] Completed (WARNING)
Findings: 13
Fixed: 0
Blocking: 0
Duration: 387ms
Execution: Local

[dedup-guardian] Completed (PASS)
Findings: 2
Fixed: 0
Blocking: 0
Duration: 349ms
Execution: Local

[assertion-architect] Completed (PASS)
Findings: 6
Fixed: 0
Blocking: 0
Duration: 20ms
Execution: Local

[locator-healer] NOT TRIGGERED
Reason: No locator failure detected.
Duration: 14s

============== FINAL SUMMARY ==============

Agents completed: 4/4
Agents not triggered: 1
Total findings: 21
Issues fixed: 0
Blocking issues: 0
Files modified by agents: none
Playback: passed (tests/local-agents-smoke-three/local-agents-smoke-three.spec.ts, chromium, 14s)
Agent run time: 15s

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
npm run review -- --status --case "Sign Up User Flow"   # one case, with the full summary
npm run review -- --case "Sign Up User Flow" --wait     # re-run what failed or never finished, and wait
npm run review -- --case "Sign Up User Flow"            # the same; with QA_REVIEW_MODE=background the playback runs in the worker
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

### Historical AI usage

Reviews recorded before this change were run by Claude agents. Their files keep the model, tokens and
cost exactly as recorded, and `npm run review -- --status` still shows them, labelled
`Claude (historical)`, with a total of the recorded cost. Stages recorded by the old session hook carry
no usage and are shown as `usage not recorded`. Before a new generation replaces one of these files,
the file is copied byte for byte to `.automation/reviews/history/<case>.<time>.review.json`. The old
`<case>.<agent>.log` files are left in place.

The agents edit the generated page object, component or spec, so re-recording a reviewed case stops
until you add `--overwrite` (which discards their edits to its page object and spec).

## Self-healing locators

When an action on a POM locator fails because the locator no longer finds its element (an id was
renamed, a class restyled, a label changed, or a duplicate element appeared), the healer looks for the
intended element in the live page, verifies a replacement locator, retries the action once if that is
safe, and writes the repair to the one locator line in the component. It runs inside every Playwright
run through an automatic fixture in `src/fixtures/base.fixture.ts`. It is local and deterministic:
**no AI, no API key and no cost**.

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

## Flaky tests (detection and healing)

A flaky test passes and fails on the same code. Detection, classification, verification and reporting
are local and deterministic (`src/flaky/`): no AI, no API cost, nothing added per test. Fixing the
cause needs judgement, so it is the `flaky-healer` agent's job, and that agent only runs when you ask
a Claude Code session for it.

**Passive tracking.** Every browser test run appends each attempt (status, retry, repeat, worker,
error signature and category, what the locator healer did) to `.automation/flaky/history.jsonl`.
Cost: under a second per run. `QA_FLAKY_TRACKING=off` turns it off. After a local run it prints a
short hint when a test failed this run but passed before on the same code (or failed, then passed on
retry), naming the `npm run flaky -- --spec` command to confirm it. A first failure with no earlier
pass, or an environment failure (app down), gets no hint. It never re-runs anything or starts an
agent. On CI it prints one line when a test failed and then passed on retry.

**After a recording (automatic).** `flow` and `convert` start the `--case` detection below themselves,
as their last step: after the files are written and the review and its playback have finished
(`src/flaky/after-recording.ts`). `[flaky-healer]` lines say when it starts, completes, is not run or
hits an error.
- It never starts when the recording or the generation fails or is cancelled, when the dedup gate blocks
  `flow`, or when the browser was closed before any step. `npm run record` alone writes no test, so the
  check comes with `convert`.
- Once per recording: `.automation/flaky/recordings/<case>.json` remembers it. A check that was blocked,
  failed or interrupted is still owed and runs with the next `convert` of that recording.
- Any test that changes server state is capped at 5 repeats, even with an account of its own.
- It cannot fail the command or change the test: errors are printed, with the command to run it later.
  Each phase stops after 10 minutes.
- With `QA_REVIEW_MODE=background`, the worker runs it after the playback; read the result with
  `npm run flaky -- --report`.
- `QA_FLAKY_AUTO=off` turns it off. It detects and classifies only; it never starts the agent.

| Command | What it does |
| --- | --- |
| `npm run flaky` | Classify the recorded history. Runs no tests |
| `npm run flaky -- --spec <path>` (or `--case "<case>"`) | Detect: 10 isolated repeats, `--workers=1 --retries=0`, Chromium; more runs only if exactly one failed |
| `… --parallel` | Also run the spec next to the specs that share its account (`--workers=3`) |
| `… --test "<Describe › title>" --repeat 20 --project firefox` | Narrow or widen the detection |
| `npm run flaky -- --verify --spec <path> --note "…"` | After a fix: tsc, the affected specs once, then 10–30 repeats (95% confidence) |
| `npm run flaky -- --preflight <file>…` | Read-only: may these files be edited now? |
| `npm run flaky -- --report` | Print `.automation/flaky/reports/latest.md` |

**Classifications.** A single failure is never called flaky. Environment failures (connection refused,
HTTP 5xx, browser crash) don't count against a test. Evidence only counts runs of the test's current
code: a hash of the spec, its page objects and the component members it drives.

| Class | Meaning | Owner |
| --- | --- | --- |
| `FLAKY_INTERMITTENT` | Fails some isolated runs (timing, race, async content) | flaky-healer |
| `FLAKY_PARALLEL` | Clean alone, fails next to specs sharing its account or state | flaky-healer |
| `STATE_DEPENDENT` | Passes the first runs, then always fails: each run breaks the next one's state | flaky-healer |
| `SUSPECTED_FLAKY` | Mixed results in ordinary runs, or passed on a CI retry: confirm with `--spec` | — |
| `LOCATOR_DRIFT` | Passes only because the runtime healer swapped a locator | locator-healer |
| `CONSISTENT_FAILURE` | Fails every run: broken test or application change, not flaky | person / locator-healer |
| `ENVIRONMENT` | Mostly infrastructure failures: re-run later | person |
| `STABLE` / `INSUFFICIENT_EVIDENCE` | 10+ clean runs / not enough runs yet | — |

Static evidence for the test under investigation (not a project-wide lint):

| Rule | Meaning |
| --- | --- |
| FT-001 | A hardcoded account that other specs also use |
| FT-002 | Fixed "unique" data in a create or register flow |
| FT-003 | An expected value that depends on server state |
| FT-004 | A navigation straight after a state-changing step, with no wait in between |
| FT-005 | A positional locator on the failing step |

Findings the review agents already stored (AA-003/005/008, PA-007) are reused, not detected again.

**Safety.**
- Detection runs with `QA_LOCATOR_HEALER=report`, so it never writes the POM.
- It holds the Playwright-run lock for the whole session, so review agents wait.
- It refuses to start while another test run, the review worker or an active review touches the same
  files.
- A spec that changes server state (orders, cart, registration) with a shared account is capped at 5
  repeats; pass `--allow-mutating` to run more.

**Fixing, in order, one agent at a time.**
1. **locator-healer** for LOCATOR causes (`npm run heal -- --spec …`).
2. **flaky-healer** for SYNC, ISOLATION, TEST_DATA and STATE causes: ask Claude Code to "run the flaky
   healer". It may make shared fixes after reviewing every affected test; see
   `.claude/agents/flaky-healer.md`.
3. **assertion-architect** if an expected value really must change.
4. **pom-architect** or **dedup-guardian** for anything escalated to them.

Every fix ends with `--verify`. Only `FIXED_VERIFIED` counts as fixed:
- `STILL_FLAKY`: the test failed again.
- `REGRESSION`: a spec that passed before now fails.
- `PRE_EXISTING`: a spec in the regression set was already failing before the fix, so it isn't blamed
  on it.

Results are appended to `.automation/flaky/fixes.jsonl`.

## Recording a flow with the pom-architect agent

For a new flow, prefer the `pom-architect` agent (`.claude/agents/pom-architect.md`) over writing
selectors by hand:

1. Give Claude the test case name (e.g. `--case "Sign Up User Flow"`).
2. It runs `npm run record -- --case "..."` — you perform the flow in the browser that opens, then
   close the window to finish recording.
3. Claude reads the recording, reuses or scaffolds a component, groups the raw actions into
   intent-named methods, writes the case page object that drives it, and writes a spec.

The agent authors the POM itself with judgment, rather than running the deterministic `convert`
stage — use it when you want maintainable output. Use `npm run flow` for the mechanical pipeline,
or `npm run codegen -- <url>` if you just want to eyeball selectors and adapt them by hand.

## Running and debugging tests

| Command                                                     | Purpose                                          |
| ----------------------------------------------------------- | ------------------------------------------------ |
| `npm test`                                                  | Run everything headless, all browsers            |
| `npm run test:headed`                                       | Run with a visible browser                       |
| `npm run test:debug`                                        | Run with the Playwright Inspector (step through) |
| `npx playwright test tests/example/playwright-home.spec.ts` | Run one file                                     |
| `npx playwright test -g "has the correct title"`            | Run tests matching a name                        |
| `npx playwright show-trace <trace.zip>`                     | Open the trace viewer for a failed run           |
| `npm run report`                                            | Open the last HTML report                        |

## Linting and formatting

- `npm run lint` / `npm run lint:fix` — ESLint, with `eslint-plugin-playwright` rules scoped to
  `tests/**/*.ts` (via `eslint.config.js`).
- `npm run format` / `npm run format:check` — Prettier over the whole repo.

## Environment configuration

- Copy `.env.example` to `.env` and set `BASE_URL`.
- `src/utils/env.ts`'s `getBaseUrl()` and `playwright.config.ts`'s `use.baseURL` both read
  `process.env.BASE_URL`, defaulting to `https://playwright.dev` if unset.
- To point the framework at a real application, change `BASE_URL` and replace/extend the sample
  `PlaywrightHomePage` with page objects for that app.

## CI

`.github/workflows/playwright.yml` runs `npm ci`, installs browsers, and runs `npx playwright
test` on every push/PR to `main`. The HTML report is uploaded as a build artifact
(`playwright-report`) — download it from the workflow run to inspect a failure.

## Troubleshooting

- **"Executable doesn't exist" / browser errors** — run `npx playwright install --with-deps`.
- **Flaky test** — run `npm run flaky -- --spec <path>`. It repeats the test under controlled
  conditions, classifies the failure and its root cause, and keeps the trace and `error-context.md`
  of each failing run. See "Flaky tests (detection and healing)".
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
