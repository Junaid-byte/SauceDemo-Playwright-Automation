import { parseArgs } from 'node:util';
import type {
  ConvertOptions,
  DedupOptions,
  FlowOptions,
  RecordOptions,
  ReviewOptions,
} from './types';

function requireOption(value: string | undefined, flag: string): string {
  if (!value) throw new Error(`Missing required --${flag} option`);
  return value;
}

// Login is the default for generated tests, so the flag is the opt-out rather than the opt-in.
// parseArgs offers no alias mechanism beyond single-character `short:`, so --unauthenticated and
// its --public synonym are declared as two separate boolean options and collapsed here. `strict`
// stays on everywhere, so a misspelling is still rejected loudly instead of silently ignored.
const AUTH_OPT_OUT_OPTIONS = {
  unauthenticated: { type: 'boolean', default: false },
  public: { type: 'boolean', default: false },
} as const;

function resolveAuthenticated(values: {
  unauthenticated?: boolean | undefined;
  public?: boolean | undefined;
}): boolean {
  return !values.unauthenticated && !values.public;
}

// Screen-level component reuse is the default, so this flag is the opt-out too: it forces every
// locator of a case into one component named after the case, the way conversions behaved before
// components were routed per screen. For a screen the resolver reuses wrongly, and for nothing else.
const COMPONENT_REUSE_OPT_OUT_OPTIONS = {
  'case-component': { type: 'boolean', default: false },
} as const;

function resolveReuseComponents(values: { 'case-component'?: boolean | undefined }): boolean {
  return !values['case-component'];
}

export function parseRecordArgs(argv: string[] = process.argv.slice(2)): RecordOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      url: { type: 'string' },
      case: { type: 'string' },
      env: { type: 'string' },
      site: { type: 'string' },
      ...AUTH_OPT_OUT_OPTIONS,
    },
    strict: true,
  });
  return {
    url: values.url,
    case: requireOption(values.case, 'case'),
    env: values.env,
    site: values.site,
    authenticated: resolveAuthenticated(values),
  };
}

export function parseConvertArgs(argv: string[] = process.argv.slice(2)): ConvertOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      'recording-path': { type: 'string' },
      case: { type: 'string' },
      overwrite: { type: 'boolean', default: false },
      ...AUTH_OPT_OUT_OPTIONS,
      ...COMPONENT_REUSE_OPT_OUT_OPTIONS,
    },
    strict: true,
  });
  return {
    recordingPath: values['recording-path'],
    case: requireOption(values.case, 'case'),
    authenticated: resolveAuthenticated(values),
    reuseComponents: resolveReuseComponents(values),
    overwrite: !!values.overwrite,
  };
}

export function parseDedupArgs(argv: string[] = process.argv.slice(2)): DedupOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      'model-path': { type: 'string' },
      case: { type: 'string' },
      force: { type: 'boolean', default: false },
    },
    strict: true,
  });
  return { modelPath: values['model-path'], case: values.case, force: !!values.force };
}

// `npm run review --status` (no `--`) does not pass the flag to the script: npm takes it as its
// own config and sets npm_config_status=true instead. Both spellings must work, so the review CLI
// honours those variables too (only for its own flags; `--` arguments win).
function npmFlag(env: NodeJS.ProcessEnv, name: string): boolean {
  const value = env[`npm_config_${name}`];
  return value !== undefined && value !== '' && value !== 'false';
}

export function parseReviewArgs(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): ReviewOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      case: { type: 'string' },
      status: { type: 'boolean', default: false },
      wait: { type: 'boolean', default: false },
      // Internal: how a pipeline command starts the background worker (review-worker.ts).
      worker: { type: 'boolean', default: false },
      dir: { type: 'string' },
    },
    strict: true,
  });
  const worker = !!values.worker;
  const status = !!values.status || (!worker && npmFlag(env, 'status'));
  const npmCase =
    env.npm_config_case && env.npm_config_case !== 'true' ? env.npm_config_case : undefined;
  const caseName = values.case ?? (worker ? undefined : npmCase);
  return {
    case: status || worker ? caseName : requireOption(caseName, 'case'),
    status,
    wait: !!values.wait || (!worker && npmFlag(env, 'wait')),
    worker,
    dir: values.dir,
  };
}

export function parseFlowArgs(argv: string[] = process.argv.slice(2)): FlowOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      url: { type: 'string' },
      case: { type: 'string' },
      env: { type: 'string' },
      site: { type: 'string' },
      user: { type: 'string' },
      force: { type: 'boolean', default: false },
      overwrite: { type: 'boolean', default: false },
      ...AUTH_OPT_OUT_OPTIONS,
      ...COMPONENT_REUSE_OPT_OUT_OPTIONS,
    },
    strict: true,
  });
  return {
    url: values.url,
    case: requireOption(values.case, 'case'),
    env: values.env,
    site: values.site,
    user: values.user,
    force: !!values.force,
    authenticated: resolveAuthenticated(values),
    reuseComponents: resolveReuseComponents(values),
    overwrite: !!values.overwrite,
  };
}
