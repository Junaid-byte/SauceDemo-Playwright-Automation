import type { HealEvent, HealReport, ReportedEvent } from './types';

// Human-readable and machine-readable healing reports. The Markdown follows the SELF-HEALING REPORT
// layout; the JSON carries everything, including the ranked candidates the locator-healer agent uses
// for the cases the engine refused to decide.

const STATUS_TEXT: Record<string, string> = {
  HEALED: 'HEALED',
  HEALED_IN_MEMORY: 'HEALED (this run only)',
  SUGGESTED: 'SUGGESTED (assertion — review required)',
  AMBIGUOUS: 'AMBIGUOUS — not healed',
  UNRESOLVED: 'UNRESOLVED — not healed',
  NOT_LOCATOR: 'NOT A LOCATOR FAILURE — not healed',
  RETRY_FAILED: 'RETRY FAILED — not healed',
  RETRY_SKIPPED_UNSAFE: 'RETRY SKIPPED (unsafe) — not healed',
};

function pomUpdateText(event: HealEvent | ReportedEvent): string {
  if ('pomUpdate' in event) {
    const { status, detail } = event.pomUpdate;
    switch (status) {
      case 'PERSISTED':
        return `Successfully saved (${detail}).`;
      case 'NOT_PERSISTABLE':
      case 'SKIPPED':
        return `Not saved — ${detail}.`;
      default:
        return `${status} — ${detail}.`;
    }
  }
  if (event.status === 'HEALED') return 'Pending — decided by the reporter after the run.';
  return 'Not saved.';
}

export function renderEventMarkdown(event: HealEvent | ReportedEvent): string {
  const pom = event.declaration
    ? `${event.declaration.file} (${event.declaration.className}.${event.declaration.property})`
    : 'not a POM property declaration';
  const broken = event.declaration ? event.declaration.expression : `page.${event.original}`;
  const unresolved = [
    ...(event.status === 'HEALED' || event.status === 'HEALED_IN_MEMORY' ? [] : [event.failure.reason]),
    ...(event.notes ?? []).filter((n) => /not written|not a POM|no fingerprint|review/.test(n)),
  ];
  const lines = [
    'SELF-HEALING REPORT',
    '',
    `Test: ${event.test.title} (${event.test.file}, ${event.test.project})`,
    `POM: ${pom}`,
    `Action: ${event.action}`,
    '',
    'Broken locator:',
    `  ${broken}`,
    '',
    'Updated locator:',
    `  ${event.replacement?.expression ?? '(none)'}`,
    '',
    `Reason: ${event.failure.reason}.`,
    `Verification: ${event.verification ?? 'not attempted'}.`,
    `Retry: ${event.retry ?? 'not attempted'}.`,
    `POM update: ${pomUpdateText(event)}`,
  ];
  if (unresolved.length) lines.push(`Unresolved issues: ${unresolved.join('; ')}.`);
  if (event.candidates?.length && event.status !== 'HEALED' && event.status !== 'HEALED_IN_MEMORY') {
    lines.push('Top candidates:');
    for (const c of event.candidates.slice(0, 3)) {
      lines.push(
        `  - ${c.score} <${c.tag}${c.role ? ` role=${c.role}` : ''}> "${(c.name || c.text).slice(0, 60)}"` +
          `${c.container ? ` in section "${c.container}"` : ''}`,
      );
    }
  }
  lines.push('', `Status: ${STATUS_TEXT[event.status] ?? event.status}`);
  return lines.join('\n');
}

export function countByStatus(events: ReportedEvent[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) {
    counts[event.status] = (counts[event.status] ?? 0) + 1;
    if (event.pomUpdate.status === 'PERSISTED') counts.PERSISTED = (counts.PERSISTED ?? 0) + 1;
  }
  return counts;
}

export function renderReportMarkdown(report: HealReport): string {
  const counts = Object.entries(report.counts)
    .map(([status, n]) => `${status}: ${n}`)
    .join(', ');
  return [
    `# Locator healing report — ${report.runId}`,
    '',
    `Generated ${report.generatedAt} · mode ${report.mode} · POM updates: ${report.persistence}`,
    '',
    `Summary: ${counts || 'no locator failures'}`,
    '',
    ...report.events.map((event) => ['```text', renderEventMarkdown(event), '```', ''].join('\n')),
  ].join('\n');
}

export function consoleSummary(report: HealReport, reportPath: string): string {
  const lines = [`\nLocator healer: ${report.events.length} event(s) — ${reportPath}`];
  for (const event of report.events) {
    const where = event.declaration
      ? `${event.declaration.className}.${event.declaration.property}`
      : event.original;
    const to = event.replacement ? ` -> ${event.replacement.expression}` : '';
    lines.push(`  [${event.status}] ${where}${to} (POM: ${event.pomUpdate.status})`);
  }
  return lines.join('\n');
}
