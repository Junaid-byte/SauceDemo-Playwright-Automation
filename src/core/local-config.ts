import { exists, readTextFile } from './file-utils';
import { localConfigPath } from './paths';

export interface LocalConfigUser {
  username: string;
  password: string;
}

export interface LocalConfigEnvironment {
  baseUrl?: string;
}

export interface LocalConfig {
  defaults: {
    env: string;
    user: string;
  };
  environments?: Record<string, LocalConfigEnvironment>;
  users: Record<string, LocalConfigUser>;
}

export interface ResolvedUserProfile {
  profile: string;
  username: string;
  password: string;
}

export class LocalConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalConfigError';
  }
}

// Record & Play needs real credentials to drive the app's login flow, and this project has no
// secrets manager — local.config.json (gitignored) is the only place they may live. Loading it
// is required, not optional, so a missing file fails loudly here instead of silently recording
// an unauthenticated session.
export async function loadLocalConfig(): Promise<LocalConfig> {
  const configPath = localConfigPath();
  if (!(await exists(configPath))) {
    throw new LocalConfigError(
      `local.config.json not found at ${configPath}.\n\n` +
        'This file is required for Record & Play so credentials never need to be typed in ' +
        'manually. Copy local.config.example.json to local.config.json and fill in your ' +
        'environments and users, then try again.',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(await readTextFile(configPath));
  } catch (error) {
    throw new LocalConfigError(
      `local.config.json at ${configPath} is not valid JSON: ` +
        (error instanceof Error ? error.message : String(error)),
    );
  }

  return validateLocalConfig(parsed, configPath);
}

// Same load, but absence is an answer rather than an error — for callers that can still do
// something useful without the file: the runtime fixtures in src/fixtures/base.fixture.ts (CI
// never has local.config.json, since it's gitignored) and `npm run flow --unauthenticated`, which
// needs no credentials at all. Only LocalConfigError is swallowed; a genuine I/O fault still
// propagates.
export async function readOptionalLocalConfig(): Promise<LocalConfig | undefined> {
  try {
    return await loadLocalConfig();
  } catch (error) {
    if (error instanceof LocalConfigError) return undefined;
    throw error;
  }
}

function validateLocalConfig(config: unknown, configPath: string): LocalConfig {
  const candidate = config as Partial<LocalConfig> | null;
  if (!candidate || typeof candidate !== 'object') {
    throw new LocalConfigError(`local.config.json at ${configPath} must contain a JSON object.`);
  }
  if (!candidate.defaults?.env) {
    throw new LocalConfigError(`local.config.json is missing "defaults.env" (${configPath}).`);
  }
  if (!candidate.defaults?.user) {
    throw new LocalConfigError(`local.config.json is missing "defaults.user" (${configPath}).`);
  }
  if (!candidate.users || Object.keys(candidate.users).length === 0) {
    throw new LocalConfigError(`local.config.json has no "users" configured (${configPath}).`);
  }
  return candidate as LocalConfig;
}

// Never logs or embeds the resolved password — callers get it back for handing to the login
// flow only, and must not print `ResolvedUserProfile` wholesale.
export function resolveUserProfile(
  config: LocalConfig,
  requestedProfile?: string,
): ResolvedUserProfile {
  const profile = requestedProfile ?? config.defaults.user;
  const user = config.users[profile];
  if (!user) {
    const available = Object.keys(config.users)
      .map((name) => `- ${name}`)
      .join('\n');
    throw new LocalConfigError(
      `User profile "${profile}" was not found in local.config.json.\n\n` +
        `Available users:\n${available}`,
    );
  }

  const missingFields = [!user.username && 'username', !user.password && 'password'].filter(
    (field): field is string => Boolean(field),
  );
  if (missingFields.length > 0) {
    throw new LocalConfigError(
      `User profile "${profile}" in local.config.json is missing required field(s): ` +
        `${missingFields.join(', ')}.`,
    );
  }

  return { profile, username: user.username, password: user.password };
}
