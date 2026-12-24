import path from 'node:path';
import { AGENT_HEAL_STATUSES } from './config';
import type { HealEvent } from './types';

// What the locator-healer agent would be handed for one run's heal events. Shared by the recording
// pipeline's heal check (src/healer/pipeline.ts) and the reporter of an ordinary test run, so both
// describe the same broken locators the same way — which is what lets a test run see that a review
// already sent the agent to exactly these locators, and not send it again.

export interface LocatorHealerWork {
  /** Sorted `file#Class.property|original` of every locator left for the agent, one per line. */
  signature: string;
  /** Repo-relative specs those locators failed in. */
  specs: string[];
  healed: number;
  unresolved: number;
}

export function locatorHealerWork(
  events: Pick<HealEvent, 'status' | 'test' | 'original' | 'declaration'>[],
  rootDir: string,
): LocatorHealerWork | undefined {
  const open = events.filter((e) => AGENT_HEAL_STATUSES.has(e.status));
  if (open.length === 0) return undefined;
  const repoRelative = (file: string) =>
    (path.isAbsolute(file) ? path.relative(rootDir, file) : file).split(path.sep).join('/');
  const keys = open.map((e) =>
    e.declaration
      ? `${repoRelative(e.declaration.file)}#${e.declaration.className}.${e.declaration.property}|${e.original}`
      : `${repoRelative(e.test.file)}|${e.original}`,
  );
  return {
    signature: [...new Set(keys)].sort().join('\n'),
    specs: [...new Set(open.map((e) => repoRelative(e.test.file)))].sort(),
    healed: events.filter((e) => e.status === 'HEALED' || e.status === 'HEALED_IN_MEMORY').length,
    unresolved: open.length,
  };
}
