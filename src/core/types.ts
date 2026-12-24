// ---------- Agents / skills ----------

export type AgentName = string;

export type AgentKind = 'agent' | 'skill';

export interface AgentSummary {
  name: AgentName;
  kind: AgentKind;
  filePath: string;
  description: string;
  tools: string[];
  responsibilities: string[];
}

// ---------- Runtime config ----------

export interface RuntimeCredentials {
  username?: string;
  password?: string;
}

export interface RuntimeContext {
  environment: string;
  baseUrl: string;
  credentials: RuntimeCredentials;
}

// A (username, password) pair for driving a login. Used by the `testCredentials` runtime fixture
// (src/fixtures/base.fixture.ts), which every generated spec that needs credentials destructures
// directly. Real credentials are never written into a generated spec as literals.
export interface TestCredentials {
  username: string;
  password: string;
}

// Which half of a login pair a recorded field looks like, inferred from its locator name
// (`credentialRoleForFieldName` in converter.ts). Drives whether a spec sources that field's value
// from the `testCredentials` fixture instead of the value typed during recording.
export type CredentialRole = 'username' | 'password';

// ---------- CLI option shapes ----------

export interface RecordOptions {
  url?: string;
  case: string;
  env?: string;
  /** Site name from src/pom/sites.json; omitted, the site `url` is on, or the default one. */
  site?: string;
  // False when --unauthenticated / --public was passed. Recording itself never authenticates; the
  // flag is carried so the printed "next step" hint keeps it for the convert stage.
  authenticated: boolean;
}

export interface ConvertOptions {
  recordingPath?: string;
  case: string;
  // False -> the generated spec skips the mandatory login block and is tagged @unauthenticated.
  authenticated: boolean;
  // False (CLI `--case-component`) -> skip screen-component resolution entirely and put every
  // locator in one component named after the case, the way conversions behaved before components
  // became reusable. The escape hatch for a screen whose reuse the resolver gets wrong.
  reuseComponents: boolean;
  // True -> rebuild this case's page object and spec even if they were edited since generation.
  overwrite: boolean;
}

export interface DedupOptions {
  modelPath?: string;
  case?: string;
  force: boolean;
}

export interface ReviewOptions {
  /** Required unless `status` or `worker`. */
  case?: string;
  /** Print every review's state instead of running one. */
  status: boolean;
  /** Run in this terminal and wait, instead of handing over to the background worker. */
  wait: boolean;
  /** Internal: run as the background worker. */
  worker: boolean;
  /** Internal: the reviews directory (tests). */
  dir?: string;
}

export interface FlowOptions {
  url?: string;
  case: string;
  env?: string;
  /** See RecordOptions.site. */
  site?: string;
  user?: string;
  force: boolean;
  // False -> no headless login before codegen (so no storageState), and no login block in the
  // generated spec. A public flow needs no credentials at all.
  authenticated: boolean;
  // See ConvertOptions — `flow` forwards both straight through to convert.
  reuseComponents: boolean;
  overwrite: boolean;
}

// ---------- Parser output (raw recording -> structured actions) ----------

export type LocatorStrategy =
  | 'getByRole'
  | 'getByLabel'
  | 'getByPlaceholder'
  | 'getByText'
  | 'getByTestId'
  | 'getByAltText'
  | 'getByTitle'
  | 'locator'
  // Refinements. Not element queries in their own right, but codegen chains them onto one
  // (`getByRole('button').first()`, `getByRole('listitem').filter({ hasText: 'Cart' })`), and a
  // chain the parser can't represent is a dropped step — for an assertion, a dropped assertion.
  | 'filter'
  | 'first'
  | 'last'
  | 'nth';

export type ActionKind =
  | 'goto'
  | 'click'
  | 'fill'
  | 'check'
  | 'uncheck'
  | 'selectOption'
  | 'press'
  | 'type'
  | 'hover'
  | 'expect'
  // A screen boundary inside a recording: `page.waitForURL('<url>')` or
  // `expect(page).toHaveURL('<url>')`. Codegen drops click-triggered navigations, so these markers
  // are what the recorder (navigation-journal.ts) writes, and what a person adds by hand, to tell
  // the converter where one screen ends and the next begins. The URL is actionArgs[0].
  | 'navigate'
  | 'unknown';

export type LiteralArg =
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'object'; value: Record<string, LiteralArg> }
  | { kind: 'raw'; text: string };

export interface LocatorStep {
  strategy: LocatorStrategy;
  args: LiteralArg[];
}

export interface RecordedAction {
  kind: ActionKind;
  locatorChain: LocatorStep[];
  actionArgs: LiteralArg[];
  rawText: string;
  line: number;
  /** `expect` actions only: the matcher (`toBeVisible`) and whether `.not` was applied. */
  matcher?: string;
  negated?: boolean;
  /**
   * Set when a recorder statement carried a locator chain the parser could not represent: the name
   * of the first chained method outside LOCATOR_STRATEGIES. Lets the dropped-statement warning name
   * the step that actually blocked conversion instead of citing a fixed example.
   */
  unsupportedStep?: string;
}

export interface ParsedTestBlock {
  title: string;
  actions: RecordedAction[];
}

export interface ParsedRecording {
  sourceFilePath: string;
  testBlocks: ParsedTestBlock[];
}

// ---------- Converter output (POM model, persisted as JSON) ----------

export interface PomLocatorModel {
  propertyName: string;
  // The chain's identifying query step (the last one that isn't a `filter`/`first`/`last`/`nth`
  // refinement), kept for models written before `chain` existed. Never key duplication off these
  // two alone: a refinement-terminated chain would compare on the refinement's own arguments, so
  // `getByRole('listitem').filter({ hasText: 'Cart' })` and
  // `getByRole('button').filter({ hasText: 'Cart' })` would look identical.
  strategy: LocatorStrategy;
  args: LiteralArg[];
  // The full chain, in source order — the only sound identity for a locator. Optional so a model
  // written before modelVersion 3 still reads; dedup.ts falls back to strategy+args when absent.
  chain?: LocatorStep[];
}

export interface PomMethodParam {
  name: string;
  type: 'string';
  sampleValue: LiteralArg;
  // Set when the field this param came from looks like a login username/email or password field.
  // Undefined for ordinary test data.
  credentialRole?: CredentialRole;
}

export interface PomMethodModel {
  name: string;
  params: PomMethodParam[];
  steps: RecordedAction[];
  isGeneric: boolean;
}

// Why a component was targeted by a conversion. Reported back to the caller so a run says which
// screens it reused and which it had to create, rather than asserting one component per case.
export type ComponentTargetReason =
  // Every locator chain this screen touches is already declared by that component.
  | 'reused-content'
  // A component named after this screen already exists on disk.
  | 'reused-screen'
  // No owner existed; created one named after the screen so the next case can reuse it.
  | 'new-screen'
  // The URL carries no stable screen identity; fell back to a component named after the case.
  | 'new-case';

// The locator layer: one component per *screen*, holding every locator the recording touched on
// that screen plus the granular action/assertion methods built from it. A screen driven by several
// cases is owned by one component that each case's page object constructs. Extends BaseComponent,
// and never references a page object — the dependency runs spec -> page -> component, one way only.
export interface PomComponentModel {
  className: string;
  filePath: string;
  isNew: boolean;
  sourceUrl: string;
  locators: PomLocatorModel[];
  methods: PomMethodModel[];
  reason?: ComponentTargetReason;
}

export interface PomComponentCall {
  componentRef: string;
  methodName: string;
  args: LiteralArg[];
}

// The orchestration layer: one page object per case, extending nothing. It constructs the case's
// component(s) and exposes a single workflow method that replays the recorded calls in order — the
// class a generated spec instantiates directly.
export interface PomPageModel {
  className: string;
  filePath: string;
  workflowMethodName: string;
  params: PomMethodParam[];
  calls: PomComponentCall[];
  needsOutcomeTodo: boolean;
}

export interface PomModel {
  // Bumped to 2 when the dependency direction was inverted to spec -> page -> component: a v1 model
  // carries the locator layer under `pages` and the orchestrator under `component`, the reverse of
  // the fields below. converter.ts reads prior models tolerantly (see priorLocatorModels) so a model
  // written before the inversion still yields stable generic method names on re-convert.
  //
  // Bumped to 3 when components became screen-scoped and reusable: `components` can now hold more
  // than one entry for a case, each carrying a `reason`, and `PomLocatorModel` gained `chain`.
  // Older models still read — dedup.ts falls back to strategy+args when `chain` is absent.
  //
  // Bumped to 4 when members came to be reused by content instead of by name, and `generatedHashes`
  // was added. An older model may name a method or locator that does something else than it says, so
  // converter.ts takes no names from one.
  modelVersion: 4;
  caseSlug: string;
  caseTitle: string;
  /** Site name from src/pom/sites.json. Absent: the default site. */
  site?: string;
  sourceRecordingPath: string;
  generatedAt: string;
  components: PomComponentModel[];
  page: PomPageModel;
  specFilePath: string;
  // Repo-relative path -> content hash of the page object and spec as written. See generated-files.ts.
  generatedHashes?: Record<string, string>;
  warnings: string[];
}

// ---------- Dedup ----------

export type DedupFindingKind =
  'duplicate-locator' | 'duplicate-method-body' | 'case-component-name-collision';

export type DedupSeverity = 'blocking' | 'info';

export interface DedupFinding {
  kind: DedupFindingKind;
  severity: DedupSeverity;
  description: string;
  filePaths: string[];
  suggestedResolution: string;
}

export interface DedupReport {
  caseSlug: string;
  modelPath: string;
  generatedAt: string;
  findings: DedupFinding[];
  forced: boolean;
}

// ---------- Orchestrator ----------

export type PipelineStage = 'record' | 'convert' | 'dedup';

export interface StageReport<TResult = unknown> {
  stage: PipelineStage;
  startedAt: string;
  finishedAt: string;
  result: TResult;
  relevantAgents: AgentSummary[];
}

export interface RunReport {
  caseSlug: string;
  startedAt: string;
  finishedAt: string;
  stages: StageReport[];
}
