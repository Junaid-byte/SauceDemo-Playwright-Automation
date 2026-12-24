// Small helpers over a review manifest that the runner, the background worker, the status command and
// the healer's persistence guard all need. They used to live in .claude/hooks/review-protocol.mjs,
// shared with a Claude Code hook that drove the review agents as sub-agents; the agents now run
// locally (src/agents/), so the hook is gone and these are plain TypeScript.

interface WithRunner {
  runner?: { pid: number; startedAt: string } | null;
}

interface WithStages<S extends { agent: string }> {
  stages: S[];
}

// Well past the longest a review can take, so a pid the OS has since given to some other program
// cannot hold a review forever.
const MAX_RUNNER_AGE_MS = 3 * 60 * 60 * 1000;

export function stageOf<S extends { agent: string }>(
  manifest: WithStages<S>,
  agent: string,
): S | undefined {
  return manifest.stages.find((stage) => stage.agent === agent);
}

export function manifestRel(manifest: { caseSlug: string }): string {
  return `.automation/reviews/${manifest.caseSlug}.review.json`;
}

/** True while the CLI process that claimed this review is still alive. */
export function runnerAlive(manifest: WithRunner): boolean {
  const runner = manifest.runner;
  if (!runner) return false;
  if (Date.now() - Date.parse(runner.startedAt) > MAX_RUNNER_AGE_MS) return false;
  return pidAlive(runner.pid);
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'; // Exists, but another user's.
  }
}
