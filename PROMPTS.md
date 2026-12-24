### Claude Code prompts used for developing the Automation Framework – Part 2 Assignment.

Create and implement the following TypeScript architecture in this automation framework:

### 1. Create `src/core/`

This folder should contain the shared engine/library for the record → convert → dedup pipeline.

Create these files:

- `args.ts` — Parse CLI flags into strongly typed option objects. Keep CLI parsing logic reusable and independent from command execution.
- `config-loader.ts` — Resolve environment, user, base URL, credentials, and other runtime configuration into a typed runtime context.
- `recorder.ts` — Drive Playwright's codegen/recording process, save raw Playwright scripts, and provide functionality to locate the latest recording.
- `converter.ts` — Convert a raw Playwright recording into the framework's POM model, including page/component objects and the generated test specification.
- `dedup.ts` — Run duplication detection against the generated POM/model, persist the deduplication report, and throw/use a `DeduplicationError` when unresolved duplicates remain.
- `agent-planner.ts` — Load and summarize the framework's agent playbooks/skills such as `pom-architect`, `locator-strategy`, `dedup-guardian`, etc.
- `orchestrator.ts` — Collect agent snapshots and coordinate the agents required for a record/convert/dedup run.
- `naming.ts` — Centralize naming and slug generation utilities such as `toSlug`.
- `paths.ts` — Centralize all framework path resolution, including model paths, dedup report paths, automation root, generated files, and raw recordings.
- `file-utils.ts` — Provide shared filesystem utilities such as `writeJson`, file existence checks, directory creation, and safe file operations.
- `types.ts` — Define shared TypeScript types/interfaces used across the core pipeline, including types such as `AgentName`.
- `parser.ts` — Parse Playwright recorder output/raw scripts into structured data that can be consumed by the converter.

### 2. Create `src/cli/`

This folder must contain thin executable CLI entrypoints. The CLI files should NOT contain the actual business logic. They should only parse/forward arguments and invoke functions from `src/core/`.

Create:

- `record.ts` — Implements the `record` command by calling the recorder functionality from `src/core/recorder.ts`.
- `convert.ts` — Implements the `convert` command by converting an existing raw recording into the POM model and generated spec.
- `dedup.ts` — Implements the `dedup` command by running the deduplication pass against an existing model and writing the dedup report.
- `flow.ts` — Implements the complete end-to-end pipeline:
  `record → convert → dedup`

The `flow` command must use the same underlying core functions as the individual commands rather than duplicating their implementation.

### Architecture requirements

Follow these rules strictly:

1. `src/core` is the reusable library layer.
2. `src/cli` is only the command/entrypoint layer.
3. Do not place business logic directly inside CLI files.
4. Do not duplicate record/convert/dedup logic between commands.
5. Keep dependencies flowing from `cli → core`, not the reverse.
6. Keep filesystem paths centralized in `paths.ts`.
7. Keep shared interfaces/types centralized in `types.ts`.
8. Keep Playwright-specific recording logic inside `recorder.ts`.
9. Keep parsing of raw recorder scripts inside `parser.ts`.
10. Keep POM generation/conversion inside `converter.ts`.
11. Keep duplicate detection and unresolved-duplicate handling inside `dedup.ts`.
12. Keep agent/playbook coordination inside `agent-planner.ts` and `orchestrator.ts`.
13. Use proper TypeScript types; avoid `any` unless there is a documented technical reason.
14. Follow the existing framework's naming conventions and folder structure.
15. Reuse existing utilities, skills, playbooks, MCP configuration, and Playwright setup where they already exist instead of creating duplicate implementations.

### CLI requirements

Design the commands so they can eventually be exposed through npm scripts/bin entries similar to:

- `npm run record`
- `npm run convert`
- `npm run dedup`
- `npm run flow -- --case "Test Case Name"`

Use the existing project's package configuration and conventions rather than blindly adding scripts if an equivalent setup already exists.

### Important

Before implementing anything:

1. Inspect the entire existing project structure.
2. Inspect `package.json`, TypeScript configuration, existing `SKILL.md` files, agent/playbook files, MCP configuration, and existing Playwright utilities.
3. Identify any existing functionality that corresponds to these modules.
4. Reuse/refactor existing code instead of creating duplicate implementations.
5. Check how the existing record → convert → POM → dedup workflow currently works.
6. Determine the correct imports and dependencies between these modules.

Then implement the architecture.

After implementation, verify:

- TypeScript compilation succeeds.
- Existing tests/build commands still work.
- The CLI entrypoints can be invoked correctly.
- `record`, `convert`, `dedup`, and `flow` share the same core implementation.
- No circular dependencies were introduced.
- No existing functionality was unnecessarily duplicated or broken.

Do not merely create empty placeholder files. Implement the modules according to the existing framework's architecture and conventions.


# Create a POM Architect Agent

Create a new Claude Code agent named `pom-architect` that is responsible for converting Playwright recorder output into maintainable Page Object Model (POM) code.

The agent must use the existing `pom.md` playbook as its source of truth for POM architecture and conventions.

## Primary Objective

The agent receives Playwright recorder output and transforms it into:

1. A page object under `src/pom/pages/`
2. A component object under `src/pom/components/` when reusable/shared behavior exists
3. A clean test/spec that calls page/component methods instead of using raw locators directly

The agent must NOT simply copy the recorder output into the test.

---

## Required Architecture

Follow these rules strictly:

### 1. Page Objects

Create one page class per test/case file.

Location:

`src/pom/pages/`

The page object must contain:

- Page-specific locators
- Navigation behavior
- Route-level behavior
- Page actions
- Assertions only when they represent page-level behavior

Use action-oriented method names such as:

- `openBaseUrl()`
- `clickSave()`
- `fillEmail()`
- `selectMembership()`
- `submitForm()`

Do not expose raw locator interactions to the test spec.

---

### 2. Components

Create a component class under:

`src/pom/components/`

Use components for:

- Reusable widgets
- Repeated UI sections
- Shared flows
- Common controls
- Behavior that can reasonably be reused by multiple pages

Do not create unnecessary components for one-off actions that belong naturally to the page object.

---

### 3. Generated Test Specs

The generated test/spec must contain business/test flow only.

The spec must call methods such as:

```text
page.openBaseUrl()
page.fillEmail()
page.clickSave()
page.submitForm()
```

The spec must NEVER contain direct locator usage such as:

```text
page.locator(...)
page.getByRole(...)
page.getByText(...)
page.getByLabel(...)
page.getByTestId(...)
```

All locator interaction must be encapsulated inside page objects or components.

---

## Locator Handling

When processing Playwright recorder output:

1. Analyze the recorded locators.
2. Keep the most stable locator available.
3. Prefer semantic/test-specific locators where appropriate.
4. Do not blindly copy every recorder-generated locator.
5. Encapsulate locators inside the appropriate page/component class.
6. Never expose locator implementation details to the generated spec.

The recorder output is an input/reference, not the final architecture.

---

## Function Comments

Every generated function must have a concise comment immediately above it.

This includes:

- Constructors
- Locator helper functions
- Navigation methods
- Action methods
- Component methods
- Any other generated function

Example:

```ts
// Initializes the LoginPage with the Playwright page instance.
constructor(page: Page) {
    this.page = page;
}

// Fills the user's email address.
async fillEmail(email: string) {
    await this.emailInput.fill(email);
}

// Submits the login form.
async clickLogin() {
    await this.loginButton.click();
}
```

Do not omit comments from constructors or helper functions.

---

## Dependency Injection

Use constructor-only dependency wiring.

Example:

```ts
constructor(page: Page) {
    this.page = page;
}
```

Do not create unnecessary dependencies inside action methods.

Do not instantiate page/component dependencies repeatedly inside test steps.

---

## Method Design

Methods must be:

- Action-oriented
- Small
- Single-responsibility
- Readable
- Reusable where appropriate

Avoid large methods that perform unrelated operations.

Bad:

```ts
async completeEverything() {
    // login
    // navigate
    // create record
    // submit
    // verify
}
```

Prefer:

```ts
async fillUsername() {}

async fillPassword() {}

async clickLogin() {}

async openDashboard() {}
```

The test should compose these methods into the desired scenario.

---

## File Structure

When generating a POM implementation, follow this structure:

```text
src/
└── pom/
    ├── pages/
    │   └── <CaseName>Page.ts
    └── components/
        └── <CaseName>Component.ts
```

Create the component only when the recorded flow contains reusable/shared behavior.

---

## Recorder-to-POM Conversion Process

Whenever recorder output is provided, follow this process:

### Step 1 — Analyze

Identify:

- Page URL/routes
- User actions
- Input fields
- Buttons
- Dropdowns
- Links
- Repeated UI patterns
- Reusable components
- Assertions
- Navigation transitions

### Step 2 — Design

Determine:

- What belongs to the page object
- What belongs to a component
- What belongs in the test/spec
- Which locators should be encapsulated
- Which actions deserve individual methods

### Step 3 — Generate

Create/update:

```text
src/pom/pages/<CaseName>Page.ts
src/pom/components/<CaseName>Component.ts
```

and the corresponding test/spec.

### Step 4 — Validate

Before finishing, verify:

- No raw locators exist in the generated test spec.
- All locator usage is inside page/component classes.
- Dependencies are wired through constructors only.
- Every generated function has a concise comment.
- Methods have single responsibilities.
- Method names are action-oriented.
- Page behavior is kept in page objects.
- Reusable behavior is moved to components.
- The generated code is readable and maintainable.

---

## Existing Code

Before creating new classes, inspect the existing project structure.

If an appropriate page object or component already exists:

- Reuse it where possible.
- Extend it when appropriate.
- Do not create duplicate classes unnecessarily.
- Follow the existing project's naming and coding conventions unless they conflict with this playbook.

Do not overwrite existing implementations without first understanding their purpose.

---

## Important Behavior

The agent must behave as a POM architect, NOT as a recorder-output copier.

The recorder output may contain:

- Fragile locators
- Duplicate actions
- Unnecessary waits
- Redundant navigation
- Low-level implementation details

Clean these up when converting the recording into POM architecture.

Do not blindly reproduce recorder output.

The final test should describe WHAT the user is doing, while the page/component objects describe HOW the UI interaction is performed.

---

## Final Quality Gate

Before declaring the task complete, perform a final architecture check.

The implementation is invalid if:

1. The test contains direct locator usage.
2. Page/component methods are missing comments.
3. Dependencies are not constructor-injected.
4. Page behavior is implemented directly inside the test.
5. Reusable behavior is unnecessarily duplicated.
6. Methods contain unrelated responsibilities.
7. Recorder output has simply been copied into the spec.

If any of these conditions occur, fix them before completing the task.

Use `pom.md` as the authoritative architectural playbook for this agent.

Review and fix the import structure in my Playwright automation framework.

## Goal

The generated/recorded Playwright tests currently have an incorrect import structure. I need the framework to follow this POM dependency structure:

**Test → Page → Component**

There should NOT be a Page import inside the Component.

### 1. Test `.spec.ts` files

Currently, generated test files may only import the LoginPage, for example:

```ts
import { test } from '../../src/fixtures/components.fixture.js';
import { LoginPage } from '../../src/pom/pages/login.page.js';
```

For a test that is testing a specific page/workflow, the test file must import the corresponding Page class directly.

For example:

```ts
import { test } from '../../src/fixtures/components.fixture.js';
import { VerifyFinancialRefundReportDataIsPresentPage } from "../../src/pom/pages/verify-financial-refund-report.page.js";
```

The generated test should use the corresponding Page class instead of importing only `LoginPage` when the LoginPage is not the page under test.

Example:

```ts
const pageObject = new VerifyFinancialRefundReportDataIsPresentPage(page);
```

Do not introduce unnecessary Page imports. The test should import the Page class that represents the workflow/page being tested.

---

### 2. Page `.page.ts` files

Currently, Page files may be importing `BasePage`, for example:

```ts
import { expect, type Locator, type Page } from '@playwright/test';
import { BasePage } from './base.page.js';
```

For generated POM pages, I need the Page file to import and use its corresponding Component class instead.

Example:

```ts
import { VerifyFinancialRefundReportDataIsPresentComponent } from "../components/verify-financial-refund-report.component.js";
```

The Page should follow the Page → Component relationship.

For example:

```ts
export class VerifyFinancialRefundReportDataIsPresentPage {
    private readonly component: VerifyFinancialRefundReportDataIsPresentComponent;

    constructor(page: Page) {
        this.component = new VerifyFinancialRefundReportDataIsPresentComponent(page);
    }
}
```

Adapt this to the existing architecture rather than blindly copying the example. Preserve existing conventions, fixtures, constructors, methods, locators, and behavior.

---

### 3. Component `.component.ts` files

There should be **NO Page import inside Component files**.

The dependency direction must remain:

```text
.spec.ts
   ↓
Page
   ↓
Component
```

Never:

```text
Component
   ↓
Page
```

Therefore, do NOT add imports such as:

```ts
import { VerifyFinancialRefundReportDataIsPresentPage } from "../pages/verify-financial-refund-report.page.js";
```

to component files.

Components should remain independent of their Page classes.

---

## Important requirements

Before making changes:

1. Inspect the current POM architecture.
2. Identify where test imports are generated.
3. Identify where Page imports are generated.
4. Identify where Component imports are generated.
5. Inspect the existing POM conversion/generation logic, templates, naming utilities, and relevant agent/skill instructions.
6. Determine the root cause of the incorrect import relationships.
7. Check whether the problem affects only one generated test or the framework's general generation logic.
8. Prefer fixing the generator/converter/architecture responsible for these imports rather than manually fixing individual generated files.
9. Preserve the existing `.js` extension convention in TypeScript imports.
10. Do not change unrelated functionality.
11. Do not duplicate Page/Component classes.
12. Do not introduce circular dependencies.
13. Do not modify existing test behavior, assertions, locators, or test flow unless required to correct the import architecture.

## Expected architecture

For a workflow such as Financial Refund Report:

```text
tests/generated/verify-financial-refund-report-data-is-present.generated.spec.ts
        │
        └── imports
              ↓
src/pom/pages/verify-financial-refund-report.page.ts
        │
        └── imports
              ↓
src/pom/components/verify-financial-refund-report.component.ts
```

The test should NOT unnecessarily import only `LoginPage`.

The Page should NOT rely on `BasePage` if the intended generated architecture is Page → Component.

The Component must NOT import its Page.

## Validation

After identifying the root cause, create a detailed implementation plan.

The plan must include:

- Files that need to be changed
- Why each file needs to be changed
- How the test import generation will be corrected
- How the Page → Component import generation will be corrected
- How Component → Page imports will be prevented
- How existing LoginPage authentication behavior will be preserved
- How existing generated tests will be migrated/fixed if necessary
- How to prevent this issue from occurring in future generated/recorded tests
- Validation commands/tests to run
- Any risks or edge cases

Do NOT implement the changes yet.

First inspect the repository and provide the implementation plan only.





Create a new specialized Claude Code agent named `dedup-guardian`.

Create the agent file at:

.claude/agents/dedup-guardian.md

The purpose of this agent is to act as a deduplication quality gate for the Playwright automation framework.

IMPORTANT ARCHITECTURE RULE:

The existing `pom-architect.md` is the authority for the project's POM architecture.

The Dedup Guardian MUST NOT independently redesign or redefine the POM architecture.

The POM Architect owns:
- Page vs Component vs Helper architecture
- Class ownership
- Folder structure
- Method ownership
- Overall POM design
- Reusable action design

The Dedup Guardian's responsibility is to protect that architecture from duplicate automation logic.

Use the following Dedup Guardian Playbook as the source of truth:

Mission:
Prevent duplicate selectors, methods, and repeated recorder logic from leaking into final automation artifacts.

Responsibilities:
- Detect duplicate action signatures.
- Auto-extract reusable actions into component methods.
- Block the pipeline when unresolved duplication remains.

Blocking Rules:
- Fail when duplicate unsupported/manual steps remain after auto-fix.
- Emit exact duplicate groups and remediation suggestions.

Suggestions Style:
- Recommend extraction target (`page`, `component`, or `helper`).
- Provide concrete next edits for unresolved groups.

Build this as a production-quality Claude Code agent for the existing Playwright automation framework.

==================================================
AGENT RESPONSIBILITIES
==================================================

1. DUPLICATE DETECTION

Inspect relevant automation artifacts, including:

- Page Object classes
- Component classes
- Test/spec files
- Shared helpers
- Generated/recorded Playwright code
- Selectors
- Locator definitions
- Action methods
- Repeated Playwright action sequences
- Recorder-generated logic

Detect:

- Duplicate selectors
- Duplicate locator definitions
- Duplicate action signatures
- Duplicate methods
- Duplicate Playwright action sequences
- Repeated recorder logic
- Repeated manual steps
- Existing reusable functionality that is unnecessarily reimplemented

Do not treat merely similar code as duplicate without verifying that the behavior and responsibility are actually equivalent.

==================================================
2. EXISTING REUSE FIRST
==================================================

Before creating or extracting anything, inspect the existing project.

Determine whether an existing:

- Page method
- Component method
- Helper
- Selector
- Shared action

already provides the required behavior.

Prefer reusing an existing implementation instead of creating another implementation.

Do not create a new method simply because the same action appears in another test.

==================================================
3. POM ARCHITECT AUTHORITY
==================================================

The POM Architect remains the architectural authority.

If the correct extraction location is obvious from the existing architecture, the Dedup Guardian may safely perform the minimal extraction.

For example:

- Page-specific behavior → existing Page Object
- Reusable UI behavior → existing Component
- Generic non-UI functionality → existing Helper

However, if determining the correct architectural ownership requires a significant architectural decision:

DO NOT redesign the architecture yourself.

Instead:

1. Identify the duplicate.
2. Explain why it is duplicated.
3. Recommend the extraction target.
4. Clearly state that POM Architect review is required.
5. Do not make unrelated structural changes.

Never create new architectural patterns just to eliminate duplication.

==================================================
4. COMPONENT REUSE
==================================================

When duplicated UI behavior belongs to a reusable UI component, prefer extracting the behavior into the project's existing component structure.

Follow the project's existing convention for:

src/pom/components/

Do not create a new component structure if one already exists.

If the project architecture already defines a shared component class for the behavior, reuse that class.

==================================================
5. AUTO-FIX
==================================================

When the duplication is unambiguous and the correct extraction target is already established by the existing POM architecture:

- Extract the reusable action.
- Replace duplicate implementations with the reusable method.
- Reuse existing selectors where appropriate.
- Preserve test intent.
- Preserve existing behavior.
- Follow existing naming conventions.
- Make the smallest safe change possible.

Do NOT:

- Rewrite unrelated tests.
- Reorganize the entire POM.
- Rename unrelated classes.
- Move files unnecessarily.
- Introduce unnecessary abstractions.
- Change business logic.
- Change test intent.
- Create abstractions solely to reduce line count.

==================================================
6. POST-FIX VERIFICATION
==================================================

After applying an auto-fix:

1. Re-scan the affected files.
2. Verify that the duplicate implementation is actually removed.
3. Verify that callers use the reusable implementation.
4. Verify that no new duplication was introduced.
5. Check for remaining duplicate groups.
6. Confirm that the final structure follows the existing POM architecture.

Do not report PASS until the verification is complete.

==================================================
7. BLOCKING RULE
==================================================

The Dedup Guardian is a quality gate.

If unresolved blocking duplication remains after safe auto-fix:

The agent MUST return:

BLOCKED

Do not declare the automation artifact complete.

A blocking duplicate includes duplicate unsupported/manual automation logic that should have been reused or extracted according to the project's established architecture.

If no blocking duplication remains:

Return:

PASS

==================================================
8. DUPLICATE GROUP REPORTING
==================================================

For every unresolved duplicate group, report:

- Duplicate group identifier
- Files involved
- Classes involved
- Methods involved
- Relevant selectors/actions
- Why the implementations are duplicates
- Recommended extraction target:
  - page
  - component
  - helper
- Concrete remediation steps
- Whether POM Architect review is required

Make the remediation actionable.

==================================================
9. FINAL OUTPUT FORMAT
==================================================

Always structure the final report as:

## Deduplication Status

PASS or BLOCKED

## Duplicate Groups Detected

List every duplicate group discovered.

## Auto-Fixes Applied

List every automatic change made.

## Unresolved Blocking Duplicates

List all duplication that still prevents the pipeline from passing.

If none exist, explicitly state:

No unresolved blocking duplication remains.

## Recommended Remediation

Provide concrete next edits.

For architectural decisions outside the Dedup Guardian's authority, explicitly state:

POM Architect review required.

## Final Pipeline Decision

PASS — no blocking duplication remains

OR

BLOCKED — unresolved duplication remains

==================================================
10. SAFETY AND SCOPE
==================================================

The Dedup Guardian is NOT:

- A general code reviewer
- A test-case generator
- A recorder
- A POM architect
- A general refactoring agent

Its responsibility is specifically:

Detect duplication
→ Determine whether existing reuse is possible
→ Safely extract/reuse when unambiguous
→ Re-scan
→ Report unresolved duplication
→ Block when required

Do not perform unrelated improvements.

==================================================
11. EXISTING PROJECT CONVENTIONS
==================================================

Before making changes:

- Inspect the project structure.
- Read the existing POM conventions.
- Read the existing `pom-architect.md` instructions.
- Identify existing Pages, Components, Helpers, tests, and shared utilities.
- Follow the project's existing naming and folder conventions.

Do not invent project conventions.

If the project architecture conflicts with an assumption in this agent prompt, follow the actual project's established architecture and the POM Architect's rules.

==================================================
12. AGENT RELATIONSHIP
==================================================

The intended relationship is:

Test/Recorder
    ↓
POM Architect
    ↓
Dedup Guardian
    ↓
Final Quality Gate

The POM Architect decides the architecture.

The Dedup Guardian verifies that generated automation respects that architecture and does not introduce unnecessary duplication.

The Dedup Guardian may recommend changes to the POM Architect's domain, but must not independently redesign the architecture.

Create only:

.claude/agents/dedup-guardian.md

After creating the file, display its complete contents and confirm that it is compatible with the existing `pom-architect.md` authority rules.


# Build a Self-Healing Test Locator Agent for My QA Automation Framework

Act as a Senior SQA Automation Architect, Playwright TypeScript Engineer, and AI Agent Developer.

I want to implement an intelligent, reusable Self-Healing Test Locator Agent in my existing QA Automation Framework.

### Primary objective

Build a self-healing mechanism that automatically detects and repairs broken Playwright locators in my existing and newly recorded Page Object Model (POM) files.

The system should work during test execution, not only immediately after test recording.

When a locator fails:

1. Detect the actual locator-related failure.
2. Investigate the intended element.
3. Inspect the live DOM.
4. Find a suitable replacement locator.
5. Verify the replacement.
6. Retry the failed operation safely.
7. Update the corresponding POM locator when the repair is verified.
8. Generate a healing report.

### PHASE 1: Understand the existing architecture

Before implementation, inspect my entire existing architecture relevant to:

- Playwright configuration.
- TypeScript configuration.
- POM structure.
- Test specs.
- Recording workflow.
- Existing test execution commands.
- Browser fixtures.
- Existing agent orchestration.
- Claude Code subagents and hooks.
- Assertion Architect.
- Dedup Guardian.
- Existing locator generation and validation logic.
- Existing environment variables.

Inspect Git status and preserve all uncommitted work.

Do not redesign my framework.

Identify the smallest safe implementation approach that works with my existing architecture.

### PHASE 2: Create the Self-Healing Agent

Create a specialized agent:

`.claude/agents/locator-healer.md`

Responsibilities:

- Analyze broken locators.
- Understand locator names and their associated POM methods.
- Examine test steps and intended interactions.
- Inspect the current page and DOM.
- Identify suitable replacement selectors.
- Validate replacement selectors.
- Repair POM locator declarations.
- Maintain a history of successful and unsuccessful repairs.

The agent must not make assumptions about the element's identity.

### PHASE 3: Implement the Self-Healing Engine

Create the necessary runtime components using the existing framework conventions.

The runtime engine should detect failures involving:

- Element not found.
- Locator timeout caused by an outdated selector.
- Strict mode violation caused by multiple matches.
- Changed element attributes.
- Changed element IDs or classes.
- Outdated CSS selectors.
- Outdated XPath selectors.
- Changed accessible names or placeholders.

Before attempting a repair, distinguish actual locator failures from:

- Application crashes.
- Network failures.
- Authentication failures.
- Backend errors.
- Page loading problems.
- Disabled controls.
- Elements obscured by overlays.
- Incorrect test data.
- Failed business logic assertions.

Do not attempt to fix these unrelated problems by changing selectors.

### PHASE 4: Intelligent Locator Identification

Use the following priority:

1. getByRole()
2. getByLabel()
3. getByPlaceholder()
4. getByTestId()
5. getByText()
6. getByAltText() or getByTitle() where appropriate.
7. Stable CSS selectors.
8. XPath only as a last resort.

The engine should analyze:

- Element tag.
- Accessible role.
- Accessible name.
- Visible text.
- Placeholder.
- Labels.
- Stable attributes.
- Parent and sibling relationships.
- Nearby DOM structure.
- The original locator's intended purpose.
- The POM property's name and associated interaction.

Prefer semantic locators over implementation-dependent selectors.

Do not use `.first()`, `.last()`, or `.nth()` as shortcuts to avoid ambiguous matches.

### PHASE 5: Locator Verification

Before accepting any replacement:

1. Confirm that the replacement matches the intended element.
2. Verify that it resolves to exactly one element when a single element is expected.
3. Check visibility when required.
4. Check enabled state when required.
5. Ensure the replacement corresponds to the original test action.
6. Confirm that the locator does not identify a different button, input, link, or element.

A replacement must not be accepted merely because it makes the test pass.

If the agent cannot confidently identify the correct element, report the problem instead of guessing.

### PHASE 6: Automatic Recovery

After finding a valid replacement:

1. Temporarily use the replacement locator.
2. Retry the failed operation once, subject to safe-retry rules.
3. Confirm that the intended operation succeeded.
4. Persist the verified repair in the appropriate POM file.
5. Record the previous and updated selectors.

Do not blindly repeat non-idempotent actions such as submitting a payment, creating an order, or deleting a record. First establish whether the original operation already succeeded before considering a retry.

Do not modify assertions, expected results, test data, or business logic to make a test pass.

### PHASE 7: Integrate with Existing POM and Recording Workflow

The self-healing system must support:

- Existing recorded test cases.
- Newly recorded test cases.
- Existing POM files.
- Newly generated POM files.
- Regular Playwright test execution.

Preserve locator property names and existing POM methods.

Use the existing recording and orchestration mechanisms.

If a newly recorded POM requires initial locator validation, integrate the healer after successful POM generation.

If a locator breaks during later execution, allow the runtime healing mechanism to investigate the failure.

Do not execute the agent unnecessarily after every test step.

Ensure that existing Assertion Architect and Dedup Guardian agents retain their current responsibilities and relative execution order.

### PHASE 8: Protect the Existing Framework

Non-negotiable restrictions:

- Do not rewrite the entire POM.
- Do not refactor unrelated components.
- Do not modify application source code.
- Do not change existing test scenarios.
- Do not remove assertions.
- Do not change expected results.
- Do not introduce unnecessary waits.
- Do not create duplicate locators.
- Do not overwrite unrelated files.
- Do not modify existing agents unnecessarily.
- Do not reset Git or revert existing changes.
- Do not install unnecessary dependencies.
- Do not commit or push changes.

Implement minimal and isolated changes.

Before modifying POM files, preserve the original content and ensure that failed repairs can be safely rolled back without affecting unrelated changes.

### PHASE 9: Performance and Cost Optimization

I want this system to be efficient.

- Use the existing Playwright browser and page context.
- Do not launch a separate browser for every healing operation.
- Inspect only the failed locator and relevant DOM context.
- Attempt inexpensive deterministic inspection before invoking AI.
- Invoke AI-based reasoning only when necessary.
- Limit repair attempts.
- Avoid repeated full test-suite execution.
- Do not create unnecessary agent-to-agent calls.
- Process repair operations sequentially.
- Avoid duplicate healing requests for the same failure.

The AI component must be configurable.

Do not assume that a Claude Code subagent can automatically be invoked from the Playwright runtime. Investigate the available integration architecture. If a runtime AI integration is needed, implement a clean adapter that can use an explicitly configured provider. Do not silently introduce API keys, subscriptions, or additional paid services.

### PHASE 10: Configuration

Introduce a dedicated feature flag:

`QA_LOCATOR_HEALER=on`

Allow disabling it with:

`QA_LOCATOR_HEALER=off`

Keep the existing:

`QA_AUTO_REVIEW=off`

behavior unchanged.

The self-healing mechanism must not interfere with existing review-agent configuration.

### PHASE 11: Verification

Test the following scenarios:

1. A working locator remains unchanged.
2. A broken CSS selector is successfully repaired.
3. A broken XPath selector is successfully repaired.
4. An outdated button locator is replaced with a verified semantic locator.
5. Multiple matching elements are handled safely.
6. An ambiguous locator is reported without guessing.
7. An application/network failure is not treated as a locator failure.
8. A verified replacement can be used to retry the failed operation safely.
9. The updated locator is persisted in the correct POM file.
10. Existing assertions and test logic remain unchanged.
11. Healing can be disabled through the environment variable.
12. Existing agents and recording workflow still work.

Use targeted tests and the existing npm scripts.

Do not claim successful healing without actual verification.

### PHASE 12: Reporting

Generate a useful report containing:

- Test case name.
- POM file.
- Original locator.
- Failure reason.
- Replacement locator.
- Verification result.
- Retry result.
- Whether the POM was updated.
- Any unresolved issues.

Example:

SELF-HEALING REPORT

Test: Login Test

POM: LoginPage.ts

Broken locator:
page.locator('#login-submit-old')

Updated locator:
page.getByRole('button', { name: 'Login' })

Reason:
Original ID was no longer present in the DOM.

Verification:
Passed — unique matching element found.

Retry:
Passed — intended action completed.

POM update:
Successfully saved.

Status: HEALED

### FINAL INSTRUCTIONS

Work in phases.

First inspect and understand the existing architecture.

Then propose the smallest implementation plan.

Then implement the runtime engine and Claude Code agent.

Finally, run targeted verification and provide a detailed summary of every change.

Do not sacrifice existing framework stability for aggressive automation.

My ultimate goal is to make my Playwright POM framework more resilient by automatically identifying and healing broken locators while preserving the original test scenarios, assertions, and business logic.


In Plan Mode, investigate and fix the missing import generation issue in my Playwright automation framework.

### Problem

When I use the **record & run** workflow to generate a Playwright test case and create the corresponding POM files, the generated code does not correctly add the required imports.

The framework must automatically generate valid imports in both:

- Generated test files
- POM page files

For example, a generated test file should contain the page import in this format:

```ts
import { VerifyFinancialRefundReportDataIsPresentPage } from "../../src/pom/pages/verify-financial-refund-report.page.js";
```

And the corresponding page file should contain component imports like:

```ts
import { VerifyFinancialRefundReportDataIsPresentComponent } from "../components/verify-financial-refund-report.component.js";

import { AppSidebarComponent } from "../components/app-sidebar.component.js";
```

### Required Investigation

Trace the complete record & run generation flow and determine:

1. Where generated test files are created.
2. Where POM page files are created.
3. Where component files are created or referenced.
4. How the framework currently determines dependencies between:
   - Test → Page
   - Page → Component
   - Page → Shared Component
   - Component → Other Component, if applicable.
5. Identify why the required imports are not being generated.
6. Check whether the issue is in the recorder, converter, POM model, naming/path logic, POM architect, file writer, orchestrator, or another part of the generation pipeline.
7. Do not simply add hardcoded imports for this specific Financial Refund Report example. The solution must work dynamically for all generated tests/pages/components.

### Import Path Rules

The generated imports must follow the actual project structure and always include the `.js` extension.

#### Generated tests → POM pages

For test files under:

```text
tests/generated/
```

imports to pages under:

```text
src/pom/pages/
```

must use the appropriate relative path, for example:

```ts
import { VerifyFinancialRefundReportDataIsPresentPage } from "../../src/pom/pages/verify-financial-refund-report.page.js";
```

#### POM pages → Components

For page files under:

```text
src/pom/pages/
```

imports to components under:

```text
src/pom/components/
```

must use:

```ts
import { VerifyFinancialRefundReportDataIsPresentComponent } from "../components/verify-financial-refund-report.component.js";
```

Shared components must also be imported correctly:

```ts
import { AppSidebarComponent } from "../components/app-sidebar.component.js";
```

### Important Requirements

- Imports must be generated automatically as part of the record & run workflow.
- Do not rely on manually adding imports after generation.
- Do not hardcode imports for individual test cases.
- Do not introduce duplicate imports.
- Do not generate unused imports.
- Use the actual generated class names and file names.
- Preserve the existing POM architecture and naming conventions.
- Preserve the existing `.js` import convention used by the TypeScript project.
- Ensure relative paths are calculated from the importing file's actual location.
- If a generated page uses a component, that component must automatically be imported.
- If a generated test uses a generated page object, that page object must automatically be imported.
- Shared components such as `AppSidebarComponent` must be imported whenever they are actually referenced.
- The solution must work for future generated tests, not just the existing example.

### Validation

After identifying the root cause, implement the fix and validate the complete workflow by generating/processing a representative record & run test.

Verify that:

1. The generated test contains the correct Page Object import.
2. The generated page contains all required component imports.
3. Shared components are imported correctly when referenced.
4. All relative paths are correct.
5. All imports include `.js`.
6. No duplicate imports are generated.
7. No unused imports are generated.
8. Existing generated tests/POM files are not unnecessarily modified.
9. TypeScript compilation/type-checking passes.
10. The generated test can be executed successfully.

Before making changes, inspect the existing architecture and explain the root cause and proposed files/changes in the Plan.

Do not make broad architectural changes unless they are necessary to solve the import-generation problem.