import {
  ALL_AGENTS,
  ranOnClaude,
  type ReviewFinding,
  type ReviewManifest,
  type ReviewStage,
} from '../core/review-queue';
import { formatDuration } from '../core/text-utils';

// The combined terminal summary printed when the agents of a review have finished. Every figure comes
// from the manifest the agents just wrote — nothing is estimated, and nothing about models, tokens or
// cost appears for a local stage, because none was involved.

export interface SummaryOptions {
  /** Agents executed by this invocation (the rest are shown from earlier runs, or as not run). */
  ranThisRun: ReadonlySet<string>;
  /** One line about the playback (the spec run with the locator healer). */
  playback?: string;
  /** Findings listed per agent before "… and N more". */
  maxListed?: number;
}

type Kind = 'completed' | 'failed' | 'not-run' | 'not-triggered' | 'queued';

function kindOf(stage: ReviewStage | undefined): Kind {
  switch (stage?.status) {
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'not-triggered':
      return 'not-triggered';
    case 'queued':
    case 'running':
      return 'queued';
    default:
      return 'not-run';
  }
}

function counts(findings: ReviewFinding[] | undefined) {
  const list = findings ?? [];
  return {
    total: list.length,
    fixed: list.filter((f) => f.resolution === 'fixed').length,
    blocking: list.filter((f) => f.severity === 'blocking' && f.resolution === 'open').length,
  };
}

function executionOf(stage: ReviewStage): string {
  if (ranOnClaude(stage)) {
    const model = stage.model ?? stage.usage?.model;
    return `Claude (historical record${model ? `, ${model}` : ''}; not run by this command)`;
  }
  return stage.engine === 'deterministic' ? 'Local (deterministic triage)' : 'Local';
}

const ORDER: Record<string, number> = { blocking: 0, warning: 1, info: 2 };

function findingLine(f: ReviewFinding): string {
  const where = f.file ? ` (${f.file}${f.line ? `:${f.line}` : ''})` : '';
  const rule = f.rule ? `${f.rule} ` : '';
  const tag = f.resolution === 'fixed' ? 'fixed' : f.severity;
  return `  - [${tag}] ${rule}${f.description}${where}`;
}

export function renderAgentsSummary(manifest: ReviewManifest, options: SummaryOptions): string {
  const { ranThisRun, playback, maxListed = 6 } = options;
  const lines: string[] = ['', '========== TEST AUTOMATION AGENTS SUMMARY ==========', ''];
  lines.push(`Case: ${manifest.caseTitle}`, '');

  let completed = 0;
  let failed = 0;
  let notTriggered = 0;
  let notRun = 0;
  let totalFindings = 0;
  let fixed = 0;
  let blocking = 0;
  let durationMs = 0;
  let externalCalls = false;
  const modified = new Set<string>();

  const agents = [
    ...ALL_AGENTS,
    ...manifest.stages.map((s) => s.agent).filter((a) => !ALL_AGENTS.includes(a)),
  ];
  for (const agent of agents) {
    const stage = manifest.stages.find((s) => s.agent === agent);
    const kind = kindOf(stage);
    const name = `[${agent}]`;
    if (!stage) {
      notRun += 1;
      lines.push(`${name} NOT RUN`, 'Reason: this review predates the agent.', '');
      continue;
    }
    const ranNow = ranThisRun.has(agent);
    if (ranNow && stage.engine && stage.engine !== 'local') externalCalls = true;
    // Time spent by every agent this invocation ran, whatever it concluded.
    if (ranNow && kind !== 'completed') durationMs += stage.durationMs ?? 0;
    if (kind === 'not-triggered') {
      notTriggered += 1;
      lines.push(
        `${name} NOT TRIGGERED`,
        `Reason: ${stage.reason ?? 'No locator failure detected.'}`,
      );
      if (stage.durationMs !== undefined && ranNow)
        lines.push(`Duration: ${formatDuration(stage.durationMs)}`);
      lines.push('');
      continue;
    }
    if (kind === 'not-run' || kind === 'queued') {
      notRun += 1;
      lines.push(
        `${name} ${kind === 'queued' ? 'QUEUED' : 'NOT RUN'}`,
        `Reason: ${stage.reason ?? (kind === 'queued' ? 'waiting to run' : 'not required')}`,
        '',
      );
      continue;
    }
    if (kind === 'failed') {
      failed += 1;
      lines.push(
        `${name} FAILED`,
        `Reason: ${stage.reason ?? 'unknown'}`,
        `Execution: ${executionOf(stage)}`,
        '',
      );
      continue;
    }

    completed += 1;
    const c = counts(stage.findings);
    totalFindings += c.total;
    fixed += c.fixed;
    blocking += c.blocking;
    if (ranNow) durationMs += stage.durationMs ?? 0;
    for (const file of stage.filesModified ?? []) modified.add(file);
    const when = ranNow
      ? ''
      : ` — from an earlier run${stage.cachedFrom ? ` (files unchanged since ${stage.cachedFrom})` : ''}`;
    lines.push(`${name} Completed (${stage.outcome ?? 'UNKNOWN'})${when}`);
    lines.push(`Findings: ${stage.findings ? c.total : 'not itemised'}`);
    lines.push(`Fixed: ${c.fixed}`);
    lines.push(`Blocking: ${c.blocking}`);
    if (stage.durationMs !== undefined) lines.push(`Duration: ${formatDuration(stage.durationMs)}`);
    lines.push(`Execution: ${executionOf(stage)}`);
    const listed = [...(stage.findings ?? [])].sort(
      (a, b) =>
        Number(a.resolution === 'fixed') - Number(b.resolution === 'fixed') ||
        (ORDER[a.severity] ?? 3) - (ORDER[b.severity] ?? 3),
    );
    for (const f of listed.slice(0, maxListed)) lines.push(findingLine(f));
    if (listed.length > maxListed) {
      lines.push(
        `  … and ${listed.length - maxListed} more: npm run review -- --status --case "${manifest.caseTitle}"`,
      );
    }
    lines.push('');
  }

  const required = completed + failed;
  lines.push('============== FINAL SUMMARY ==============', '');
  lines.push(`Agents completed: ${completed}/${required}`);
  if (failed > 0) lines.push(`Agents failed: ${failed}`);
  lines.push(`Agents not triggered: ${notTriggered}`);
  if (notRun > 0) lines.push(`Agents not run: ${notRun}`);
  lines.push(`Total findings: ${totalFindings}`);
  lines.push(`Issues fixed: ${fixed}`);
  lines.push(`Blocking issues: ${blocking}`);
  lines.push(`Files modified by agents: ${modified.size > 0 ? [...modified].join(', ') : 'none'}`);
  if (playback) lines.push(`Playback: ${playback}`);
  if (ranThisRun.size > 0) lines.push(`Agent run time: ${formatDuration(durationMs)}`);
  lines.push('');
  const historical = manifest.stages.filter(ranOnClaude).length;
  lines.push(
    historical > 0
      ? `Execution mode: LOCAL (${historical} stage(s) above are historical Claude records, shown as recorded)`
      : 'Execution mode: LOCAL',
  );
  lines.push(`External AI/API calls: ${externalCalls ? 'see the stages above' : 'NONE'}`);
  lines.push('', '============================================');
  return lines.join('\n');
}

/** One line per stage, for `npm run review --status` and logs. */
export function stageLabel(stage: ReviewStage): string {
  switch (kindOf(stage)) {
    case 'completed':
      return `Completed (${stage.outcome ?? 'UNKNOWN'})`;
    case 'failed':
      return 'FAILED';
    case 'not-triggered':
      return 'NOT TRIGGERED';
    case 'queued':
      return stage.status === 'running' ? 'RUNNING' : 'QUEUED';
    default:
      return 'NOT RUN';
  }
}
