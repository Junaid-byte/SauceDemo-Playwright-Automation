import fs from 'node:fs/promises';
import path from 'node:path';
import { reviewsDir } from '../core/paths';
import {
  archiveAiHistory,
  LOCATOR_HEALER_CASE,
  saveReviewManifest,
  STATIC_AGENTS,
  type ReviewFinding,
  type ReviewManifest,
  type ReviewStage,
} from '../core/review-queue';
import { redactSecrets } from '../core/text-utils';
import type { HealReport, ReportedEvent } from '../healer/types';
import { renderAgentsSummary } from './summary';

// locator-healer, local. The healing itself is the runtime engine in src/healer/, active in every
// playback: it detects a locator failure, probes the DOM and accessibility tree, uses the element's
// stored fingerprint and the POM's own locator, ranks the fallback strategies, verifies that the
// replacement matches exactly one element that can take the action, retries the step, and — after
// the run, once every test has ended — writes only verified repairs into the POM (persist.ts:
// backup, single-initializer rewrite, type-check, rollback).
//
// This stage turns that run's healing report into the agent's result. It never guesses: whatever the
// engine could not verify stays open as FAILED or NEEDS_MANUAL_REVIEW, with the ranked candidates as
// evidence for whoever fixes it. (It replaces a Claude agent that used to be sent those entries.)

export type HealingOutcome = 'HEALED' | 'NEEDS_MANUAL_REVIEW' | 'FAILED';

export interface HealingAssessment {
  /** False when no event concerned a locator (nothing failed, or only non-locator failures). */
  triggered: boolean;
  outcome?: HealingOutcome;
  findings: ReviewFinding[];
  /** Why the stage was not triggered. */
  reason?: string;
  /** Repairs written into POM files. */
  persisted: number;
  filesModified: string[];
}

const MANUAL = new Set(['AMBIGUOUS', 'SUGGESTED', 'RETRY_SKIPPED_UNSAFE']);
const FAILED = new Set(['UNRESOLVED', 'RETRY_FAILED']);

function member(event: ReportedEvent): string {
  return event.declaration
    ? `${event.declaration.className}.${event.declaration.property}`
    : event.original;
}

function candidatesText(event: ReportedEvent): string {
  const top = (event.candidates ?? []).slice(0, 3);
  if (top.length === 0) return '';
  return ` Candidates: ${top
    .map((c) => `${c.role || c.tag}${c.name ? ` "${c.name}"` : ''} (score ${c.score.toFixed(1)})`)
    .join('; ')}.`;
}

export function assessHealing(events: ReportedEvent[], root: string): HealingAssessment {
  const rel = (file: string) =>
    (path.isAbsolute(file) ? path.relative(root, file) : file).split(path.sep).join('/');
  const findings: ReviewFinding[] = [];
  const filesModified = new Set<string>();
  let persisted = 0;
  let locatorEvents = 0;
  const seen = new Set<string>();
  for (const event of events) {
    const key = `${member(event)}|${event.original}|${event.status}|${event.pomUpdate.status}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const file = rel(event.declaration?.file ?? event.test.file);
    const who = `${member(event)} (test "${event.test.title}")`;
    if (event.status === 'NOT_LOCATOR') {
      findings.push({
        rule: 'LH-005',
        severity: 'info',
        resolution: 'open',
        file,
        description: `${who}: the failure is not a locator problem — ${event.failure.reason}`,
      });
      continue;
    }
    locatorEvents += 1;
    if (event.status === 'HEALED' && event.pomUpdate.status === 'PERSISTED') {
      persisted += 1;
      filesModified.add(file);
      findings.push({
        rule: 'LH-001',
        severity: 'info',
        resolution: 'fixed',
        file,
        description: `${who}: "${event.declaration?.expression ?? event.original}" was broken; replaced by the verified "${event.replacement?.expression}" (${event.verification ?? 'unique match'}) and written to the POM.`,
      });
    } else if (event.status === 'HEALED' || event.status === 'HEALED_IN_MEMORY') {
      findings.push({
        rule: 'LH-002',
        severity: 'warning',
        resolution: 'open',
        file,
        description: `${who}: healed during the run with "${event.replacement?.expression}", but the POM was not updated (${event.pomUpdate.status}: ${event.pomUpdate.detail}).`,
      });
    } else if (MANUAL.has(event.status)) {
      findings.push({
        rule: 'LH-003',
        severity: 'blocking',
        resolution: 'open',
        file,
        description: `NEEDS_MANUAL_REVIEW — ${who}: ${event.status} (${event.failure.reason}); "${event.original}" was left unchanged.${event.replacement ? ` Verified proposal: ${event.replacement.expression}.` : ''}${candidatesText(event)}`,
      });
    } else if (FAILED.has(event.status)) {
      findings.push({
        rule: 'LH-004',
        severity: 'blocking',
        resolution: 'open',
        file,
        description: `FAILED — ${who}: ${event.status} (${event.failure.reason}); no element could be verified as the intended one, so "${event.original}" was left unchanged.${candidatesText(event)}`,
      });
    }
  }
  const redacted = findings.map((f) => ({ ...f, description: redactSecrets(f.description) }));
  if (locatorEvents === 0) {
    const notLocator = events.find((e) => e.status === 'NOT_LOCATOR');
    return {
      triggered: false,
      findings: redacted,
      reason: notLocator
        ? `No locator failure detected; the run failed for another reason: ${notLocator.failure.reason}`
        : 'No locator failure detected.',
      persisted: 0,
      filesModified: [],
    };
  }
  // FAILED: an element could not be found at all. NEEDS_MANUAL_REVIEW: candidates exist but none was
  // safe to apply, or a heal was not persisted. HEALED: every locator failure was repaired and written.
  const open = redacted.filter((f) => f.resolution === 'open' && f.severity !== 'info');
  return {
    triggered: true,
    outcome: open.some((f) => f.rule === 'LH-004')
      ? 'FAILED'
      : open.length > 0
        ? 'NEEDS_MANUAL_REVIEW'
        : 'HEALED',
    findings: redacted,
    persisted,
    filesModified: [...filesModified],
  };
}

/** The JSON healing report behind a Markdown report path (repo-relative or absolute). */
export async function readHealReport(
  reportPath: string,
  root: string,
): Promise<HealReport | undefined> {
  const json = path.resolve(root, reportPath.replace(/\.md$/, '.json'));
  try {
    return JSON.parse(await fs.readFile(json, 'utf-8')) as HealReport;
  } catch {
    return undefined;
  }
}

/** The stage fields for an assessment. */
export function stageFromAssessment(
  assessment: HealingAssessment,
  startedAt: number,
): Partial<ReviewStage> {
  const timing = {
    startedAt: new Date(startedAt).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    engine: 'local' as const,
  };
  if (!assessment.triggered) {
    return {
      ...timing,
      status: 'not-triggered',
      reason: assessment.reason,
      findings: assessment.findings,
      outcome: undefined,
    };
  }
  return {
    ...timing,
    status: 'completed',
    outcome: assessment.outcome,
    findings: assessment.findings,
    reason: undefined,
    filesModified: assessment.filesModified,
  };
}

/**
 * After an ordinary test run (not a pipeline playback): records the run's healing in
 * .automation/reviews/locator-healer.review.json and prints the agents summary. In-process and
 * local; called by the locator-healer reporter once every test has ended.
 */
export async function recordTestRunHealing(
  reported: ReportedEvent[],
  reportPath: string,
  options: { root: string; dir?: string; log?: (line: string) => void },
): Promise<ReviewManifest> {
  const { root, dir = reviewsDir(), log = console.log } = options;
  const startedAt = Date.now();
  const assessment = assessHealing(reported, root);
  const specs = [...new Set(reported.map((e) => e.test.file))].map((f) =>
    (path.isAbsolute(f) ? path.relative(root, f) : f).split(path.sep).join('/'),
  );
  const now = new Date().toISOString();
  const notRun = 'no test/POM generation in this run (a plain test run)';
  const manifest: ReviewManifest = {
    version: 1,
    caseSlug: LOCATOR_HEALER_CASE,
    caseTitle: 'Locator healing after a test run',
    source: 'heal',
    createdAt: now,
    updatedAt: now,
    status: 'done',
    runner: null,
    specPath: specs[0] ?? null,
    modelPath: '',
    generatedFiles: [],
    converterWarnings: [],
    dedup: {
      status: 'passed',
      reportPath: null,
      findingCount: 0,
      blockingCount: 0,
      ranAt: null,
      rechecks: [],
    },
    stages: [
      ...STATIC_AGENTS.map((agent) => ({
        agent,
        status: 'skipped' as const,
        reason: notRun,
        nudges: 0,
      })),
      {
        agent: 'locator-healer',
        nudges: 0,
        ...stageFromAssessment(assessment, startedAt),
      } as ReviewStage,
    ],
    validationRequestedAt: null,
    heal: {
      status: assessment.triggered
        ? assessment.outcome === 'HEALED'
          ? 'healed'
          : 'unresolved'
        : 'not-locator',
      reportPath,
      ranAt: now,
      healed: reported.filter((e) => e.status === 'HEALED' || e.status === 'HEALED_IN_MEMORY')
        .length,
      unresolved: assessment.findings.filter((f) => f.severity === 'blocking').length,
      specs,
    },
  };
  await archiveAiHistory(LOCATOR_HEALER_CASE, dir);
  await saveReviewManifest(manifest, dir);
  const ranThisRun = new Set<string>(['locator-healer']);
  log(renderAgentsSummary(manifest, { ranThisRun, playback: playbackNote(assessment, specs) }));
  return manifest;
}

function playbackNote(assessment: HealingAssessment, specs: string[]): string | undefined {
  if (assessment.persisted === 0) return undefined;
  return `${assessment.persisted} locator repair(s) were written to the POM; confirm with: npx playwright test ${specs.join(' ')}`;
}
