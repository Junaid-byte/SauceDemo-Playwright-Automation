import path from 'node:path';
import { automationDataRoot } from '../core/paths';

// QA_LOCATOR_HEALER controls the self-healing locator engine and nothing else; QA_AUTO_REVIEW and
// the review-agent settings in src/core/review-config.ts are independent of it.
//
//   on (default) — heal at runtime, and write verified repairs to the POM after the run (not on CI)
//   report       — heal at runtime and report, but never write a file
//   off          — the engine is not installed; Playwright behaves exactly as without it
//
// Read on every call, so a test (or a shell) can switch it without restarting anything.

export type HealerMode = 'on' | 'off' | 'report';

export function healerMode(env: NodeJS.ProcessEnv = process.env): HealerMode {
  const raw = (env.QA_LOCATOR_HEALER ?? '').trim().toLowerCase();
  if (/^(0|off|false|no|disabled?)$/.test(raw)) return 'off';
  if (/^(report|report-only|dry-?run|suggest)$/.test(raw)) return 'report';
  return 'on';
}

export function healerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return healerMode(env) !== 'off';
}

export function onCi(env: NodeJS.ProcessEnv = process.env): boolean {
  const ci = (env.CI ?? '').trim();
  return ci !== '' && !/^(0|false|no)$/i.test(ci);
}

/** Whether verified repairs may be written to POM files: mode `on`, and not on CI. */
export function persistenceAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return healerMode(env) === 'on' && !onCi(env);
}

export function describePersistence(env: NodeJS.ProcessEnv = process.env): string {
  const mode = healerMode(env);
  if (mode === 'off') return 'off (QA_LOCATOR_HEALER=off)';
  if (mode === 'report') return 'report only (QA_LOCATOR_HEALER=report)';
  if (onCi(env)) return 'report only (CI)';
  return 'verified repairs are written to the POM';
}

/** .automation/locator-healer — gitignored with the rest of .automation/. */
export function healerStateDir(): string {
  return path.join(automationDataRoot(), 'locator-healer');
}

export function healerReportsDir(stateDir = healerStateDir()): string {
  return path.join(stateDir, 'reports');
}

export function fingerprintsPath(stateDir = healerStateDir()): string {
  return path.join(stateDir, 'fingerprints.json');
}

/** Where workers drop newly captured fingerprints for the reporter to merge. */
export function pendingFingerprintsDir(stateDir = healerStateDir()): string {
  return path.join(stateDir, 'fingerprints.pending');
}

export function historyPath(stateDir = healerStateDir()): string {
  return path.join(stateDir, 'history.jsonl');
}

export function backupsDir(stateDir = healerStateDir()): string {
  return path.join(stateDir, 'backups');
}

/**
 * Heal outcomes the deterministic engine would not settle: what the locator-healer agent is for.
 * HEALED / HEALED_IN_MEMORY need nothing; NOT_LOCATOR is not a locator problem at all.
 */
export const AGENT_HEAL_STATUSES: ReadonlySet<string> = new Set([
  'AMBIGUOUS',
  'UNRESOLVED',
  'RETRY_FAILED',
  'RETRY_SKIPPED_UNSAFE',
  'SUGGESTED',
]);

/** The name of the test attachment that carries heal events from a worker to the reporter. */
export const HEAL_EVENTS_ATTACHMENT = 'locator-healer-events.json';
export const HEAL_SUMMARY_ATTACHMENT = 'locator-healer.md';
