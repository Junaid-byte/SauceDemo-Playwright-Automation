import { discoverAgents } from './agent-planner';
import { convertRecording, type ConvertRecordingResult } from './converter';
import type { RunDedupResult } from './dedup';
import { assertSafeToRegenerate } from './generated-files';
import { recordFlow, type RecordFlowResult } from './recorder';
import { queueGenerationReview, runDedupWithReview } from './review-queue';
import { siteForUrl } from './sites';
import type { AgentSummary, PipelineStage, RunReport, StageReport, TestCredentials } from './types';

export interface RunFlowParams {
  url: string;
  caseSlug: string;
  caseTitle?: string;
  force?: boolean;
  storageStatePath?: string;
  /** Defaults to true. False -> the generated spec skips the mandatory login block. */
  authenticated?: boolean;
  /** Defaults to true. See ConvertRecordingParams.reuseComponents — forwarded unchanged. */
  reuseComponents?: boolean;
  /** Defaults to false. See ConvertRecordingParams.overwrite — forwarded unchanged. */
  overwrite?: boolean;
  // The exact username/password used to headlessly authenticate this recording session (resolved
  // in flow.ts from local.config.json before codegen ran). Passed straight through to convert so
  // the generated spec's mandatory login block embeds the real account used to record it.
  recordedCredentials?: TestCredentials;
  /**
   * Called once the files are on disk, before the dedup gate. The gate throws when it blocks, so
   * anything that must be reported either way belongs here, not after runFlow returns.
   */
  onGenerated?: (record: RecordFlowResult, convert: ConvertRecordingResult) => void;
}

// Narrows RunReport's generic stage list to the concrete per-stage result types, so callers can
// read (e.g.) the generated file list without casting away from `unknown`.
export interface FlowRunReport extends RunReport {
  stages: [
    StageReport<RecordFlowResult>,
    StageReport<ConvertRecordingResult>,
    StageReport<RunDedupResult>,
  ];
}

// Sits at the top of core's dependency graph: runFlow calls the exact same recordFlow /
// convertRecording / runDedup functions the standalone CLI commands call, so record/convert/dedup
// and flow share one implementation of each stage. No API calls happen here — agent metadata is
// purely descriptive, drawn from agent-planner's local markdown discovery. The review agents are
// queued, not run: every CLI entry point follows up with dispatchReview (review-runner.ts), which
// runs the five local agents (src/agents/) — no model, no API call.
export async function runFlow(params: RunFlowParams): Promise<FlowRunReport> {
  // convertRecording checks this too, but by then the user has performed the whole recording.
  await assertSafeToRegenerate({
    caseSlug: params.caseSlug,
    caseTitle: params.caseTitle ?? params.caseSlug,
    site: (await siteForUrl(params.url))?.name,
    overwrite: params.overwrite,
  });

  const startedAt = new Date().toISOString();
  const agents = await discoverAgents();

  const record = await timeStage('record', agents, () =>
    recordFlow({
      url: params.url,
      caseSlug: params.caseSlug,
      storageStatePath: params.storageStatePath,
    }),
  );

  const convert = await timeStage('convert', agents, () =>
    convertRecording({
      recordingPath: record.result.recordingPath,
      caseSlug: params.caseSlug,
      caseTitle: params.caseTitle,
      authenticated: params.authenticated,
      reuseComponents: params.reuseComponents,
      overwrite: params.overwrite,
      recordedCredentials: params.recordedCredentials,
    }),
  );

  params.onGenerated?.(record.result, convert.result);

  await queueGenerationReview({
    caseSlug: params.caseSlug,
    caseTitle: params.caseTitle ?? params.caseSlug,
    source: 'flow',
    modelPath: convert.result.modelPath,
    generatedFiles: convert.result.generatedFiles,
    warnings: convert.result.warnings,
  });

  const dedup = await timeStage('dedup', agents, () =>
    runDedupWithReview({ modelPath: convert.result.modelPath, force: params.force }),
  );

  return {
    caseSlug: params.caseSlug,
    startedAt,
    finishedAt: new Date().toISOString(),
    stages: [record, convert, dedup],
  };
}

async function timeStage<TResult>(
  stage: PipelineStage,
  agents: AgentSummary[],
  run: () => Promise<TResult>,
): Promise<StageReport<TResult>> {
  const startedAt = new Date().toISOString();
  const result = await run();
  return {
    stage,
    startedAt,
    finishedAt: new Date().toISOString(),
    result,
    relevantAgents: relevantAgentsFor(stage, agents),
  };
}

function relevantAgentsFor(stage: PipelineStage, agents: AgentSummary[]): AgentSummary[] {
  if (stage === 'convert') {
    return agents.filter((agent) => agent.name === 'pom-architect');
  }
  if (stage === 'dedup') {
    return agents.filter((agent) => agent.name === 'dedup-guardian');
  }
  return [];
}
