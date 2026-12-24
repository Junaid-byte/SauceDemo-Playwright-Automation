// Shared shapes for the self-healing locator engine (src/healer/). The runtime half runs inside
// Playwright workers; the persistence/report half runs in the runner process (the reporter) and in
// `npm run heal`. Everything that crosses that boundary is plain JSON, carried as a test attachment.

/** What one heal attempt concluded. */
export type HealStatus =
  /** Verified replacement, retried successfully, eligible to be written to the POM. */
  | 'HEALED'
  /** Verified replacement and successful retry, but not written (CI, report mode, not a declaration). */
  | 'HEALED_IN_MEMORY'
  /** An assertion's locator matched nothing; a verified replacement is proposed, nothing was retried. */
  | 'SUGGESTED'
  /** More than one element fits the intent equally well; the engine refuses to guess. */
  | 'AMBIGUOUS'
  /** No element fits the intent strongly enough. */
  | 'UNRESOLVED'
  /** The failure is not a selector problem (network, auth, crash, disabled, overlay, ...). */
  | 'NOT_LOCATOR'
  /** A verified replacement was found, but the retried action failed; nothing is kept. */
  | 'RETRY_FAILED'
  /** A replacement was found, but retrying could repeat a consequential action; not retried. */
  | 'RETRY_SKIPPED_UNSAFE';

/** What the reporter did with a HEALED event. */
export type PersistStatus =
  | 'PERSISTED'
  | 'PENDING'
  | 'CONFLICT'
  | 'DEDUP'
  | 'ROLLED_BACK'
  | 'SKIPPED'
  | 'NOT_PERSISTABLE';

export type FailureCategory = 'LOCATOR_MISSING' | 'LOCATOR_AMBIGUOUS' | 'NOT_LOCATOR';

export interface FailureClassification {
  category: FailureCategory;
  reason: string;
}

/** The constructor assignment `this.<property> = <expression>` a failing locator came from. */
export interface LocatorDeclaration {
  /** Repo-relative, forward slashes. */
  file: string;
  className: string;
  property: string;
  /** The initializer exactly as written in the file. */
  expression: string;
  /** Formatting-independent form of the initializer (locator-ast rawExpressionText). */
  printed: string;
  /** sha256 of the file's content (line endings ignored) when the declaration was read. */
  fileHash: string;
  /** False when the engine must not rewrite it; `reason` says why. */
  persistable: boolean;
  reason?: string;
}

/** A compact description of one DOM element, taken in the page by dom-probe.ts. */
export interface ElementInfo {
  index: number;
  tag: string;
  type: string;
  role: string;
  name: string;
  text: string;
  ownText: string;
  id: string;
  nameAttr: string;
  classes: string[];
  placeholder: string;
  label: string;
  testId: string;
  alt: string;
  title: string;
  ariaLabel: string;
  value: string;
  dataAttrs: Record<string, string>;
  visible: boolean;
  enabled: boolean;
  editable: boolean;
  checkable: boolean;
  selectable: boolean;
  fileInput: boolean;
  container?: { tag: string; classes: string[]; heading: string };
  siblingText: string;
}

/** What the element looked like the last time this POM locator worked. */
export type Fingerprint = Omit<ElementInfo, 'index' | 'visible' | 'enabled' | 'editable'> & {
  /** Hash of the declaration's printed initializer; a changed declaration invalidates it. */
  declarationHash: string;
  capturedAt: string;
};

/** One step of a replacement locator: a Playwright method call. */
export interface ReplacementStep {
  method:
    | 'getByRole'
    | 'getByLabel'
    | 'getByPlaceholder'
    | 'getByTestId'
    | 'getByText'
    | 'getByAltText'
    | 'getByTitle'
    | 'locator'
    | 'filter';
  args: ReplacementArg[];
}

export type ReplacementArg =
  | string
  | number
  | boolean
  | { [key: string]: ReplacementArg }
  | { $locator: ReplacementStep[] };

export interface Replacement {
  /** Which rule produced it: role, label, placeholder, testid, text, alt, title, css, xpath, relational. */
  strategy: string;
  steps: ReplacementStep[];
  /** The code written to the POM, rooted at `page`. */
  expression: string;
}

export interface CandidateSummary {
  score: number;
  evidence: string[];
  tag: string;
  role: string;
  name: string;
  text: string;
  id: string;
  container?: string;
}

export interface HealEvent {
  version: 1;
  at: string;
  status: HealStatus;
  test: { title: string; file: string; project: string };
  action: string;
  /** The failing locator, as Playwright describes it (locator.toString()). */
  original: string;
  failure: FailureClassification;
  declaration?: LocatorDeclaration;
  replacement?: Replacement;
  verification?: string;
  retry?: string;
  /** Whether the runtime allowed the reporter to write this repair (mode on, not CI, declaration). */
  persist: boolean;
  /** Top-ranked candidates, for a person or the locator-healer agent to judge. */
  candidates?: CandidateSummary[];
  notes?: string[];
}

/** A HealEvent after the reporter decided what to do with it. */
export interface ReportedEvent extends HealEvent {
  pomUpdate: { status: PersistStatus; detail: string };
}

export interface HealReport {
  version: 1;
  runId: string;
  generatedAt: string;
  mode: string;
  persistence: string;
  events: ReportedEvent[];
  counts: Record<string, number>;
}
