import { readFileSync } from 'node:fs';
import { localConfigPath } from './paths';

// Credentials a finding or log could quote: an API key or bearer token in an error message, or a
// password the recorded case typed (a generated spec embeds the recording account, and a finding
// may quote a line of it). Review files stay on this machine, but they get pasted into issues.
const SECRET_PATTERNS = [/sk-ant-[A-Za-z0-9_-]{8,}/g, /\b(Bearer)\s+[A-Za-z0-9._~+/-]{16,}=*/g];
const SECRET_ENV = /(API_KEY|AUTH_TOKEN|OAUTH_TOKEN|SECRET|PASSWORD)$/i;

export function redactSecrets(
  text: string,
  env = process.env,
  passwords = localConfigPasswords(),
): string {
  let redacted = text;
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, (_match, bearer?: unknown) =>
      bearer === 'Bearer' ? 'Bearer [redacted]' : '[redacted]',
    );
  }
  for (const [name, value] of Object.entries(env)) {
    if (!value || value.length < 6 || !SECRET_ENV.test(name)) continue;
    redacted = redacted.split(value).join(`[redacted ${name}]`);
  }
  for (const password of passwords) {
    if (password.length >= 4) redacted = redacted.split(password).join('[redacted password]');
  }
  return redacted;
}

// Read synchronously and on every call: it is tiny, and a stale copy would leak a changed password.
function localConfigPasswords(): string[] {
  try {
    const config = JSON.parse(readFileSync(localConfigPath(), 'utf8')) as {
      users?: Record<string, { password?: unknown }>;
    };
    return Object.values(config.users ?? {})
      .map((user) => user?.password)
      .filter((password): password is string => typeof password === 'string');
  } catch {
    return [];
  }
}

/** 850 -> "0.9s", 12_000 -> "12s", 75_000 -> "1m 15s". */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(Math.round(ms), 0)}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const rest = seconds % 60;
  return `${Math.floor(seconds / 60)}m${rest ? ` ${rest}s` : ''}`;
}
