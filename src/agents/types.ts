import type { ReviewManifest, ReviewFinding, StaticAgent } from '../core/review-queue';
import type { ReviewScope } from '../core/review-scope';

// The contract every local review agent implements. An agent is plain TypeScript: it reads the
// case's files, applies deterministic rules, and returns findings. A finding it can resolve with one
// unambiguous edit also carries a fix. Nothing here calls a model, a CLI or the network.

/**
 * One edit to one file, expressed against the file's *current* text: `apply` locates its target in
 * whatever text it is given (by names and AST shape, never by a remembered offset) and returns the
 * new text, or undefined when the target is no longer there. Several fixes can therefore be applied
 * one after another to the same file, and after another agent has edited it.
 */
export interface Fix {
  /** Repo-relative, forward slashes. */
  file: string;
  apply: (text: string) => string | undefined;
}

export interface LocalFinding extends ReviewFinding {
  rule: string;
  /** One edit, or several (one per file) that only count as applied when all of them are. */
  fix?: Fix | Fix[];
  /**
   * The fix is a safe annotation (a TODO marker), not a resolution: the finding stays open after it
   * is applied.
   */
  annotationOnly?: boolean;
}

export interface AgentContext {
  root: string;
  dir: string;
  manifest: ReviewManifest;
  scope: ReviewScope;
  /** File text, repo-relative path; undefined when the file does not exist. Cached per context. */
  read: (file: string) => Promise<string | undefined>;
  /** Every .ts file under src/ and tests/ (repo-relative), with its text. Built once per context. */
  project: () => Promise<Map<string, string>>;
  /** Files this generation created or updated (repo-relative). */
  runFiles: Set<string>;
  /** Files this generation created. */
  createdFiles: Set<string>;
}

export interface AnalyzeOptions {
  /** Only these rules (import-guardian's re-check after other agents edited files). */
  rules?: ReadonlySet<string>;
  /** Only these files. */
  files?: ReadonlySet<string>;
}

export interface LocalAgent {
  name: StaticAgent;
  analyze: (ctx: AgentContext, options?: AnalyzeOptions) => Promise<LocalFinding[]>;
}

export function fixesOf(finding: LocalFinding): Fix[] {
  if (!finding.fix) return [];
  return Array.isArray(finding.fix) ? finding.fix : [finding.fix];
}

/** What one agent concluded, before it is written into the manifest. */
export interface AgentOutcome {
  outcome: 'PASS' | 'WARNING' | 'BLOCKED';
  findings: ReviewFinding[];
  filesModified: string[];
}

export function outcomeOf(findings: ReviewFinding[]): AgentOutcome['outcome'] {
  const open = findings.filter((f) => f.resolution === 'open');
  if (open.some((f) => f.severity === 'blocking')) return 'BLOCKED';
  if (open.some((f) => f.severity === 'warning')) return 'WARNING';
  return 'PASS';
}

/** A finding as stored in the manifest: no fix closure, no internal flags. */
export function storedFinding(finding: LocalFinding): ReviewFinding {
  return {
    severity: finding.severity,
    resolution: finding.resolution,
    rule: finding.rule,
    ...(finding.file ? { file: finding.file } : {}),
    ...(finding.line ? { line: finding.line } : {}),
    description: finding.description,
  };
}
