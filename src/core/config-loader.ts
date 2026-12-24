import 'dotenv/config';
import { getBaseUrl } from '../utils/env.js';
import type { RuntimeContext, RuntimeCredentials } from './types';

export interface LoadRuntimeContextOverrides {
  environment?: string;
  baseUrl?: string;
}

// CLI entrypoints run standalone via tsx and never load playwright.config.ts (which does its
// own 'dotenv/config' import for `npx playwright test`) — this module loads .env itself so
// BASE_URL/QA_* apply to record/convert/dedup/flow too.
export function loadRuntimeContext(overrides: LoadRuntimeContextOverrides = {}): RuntimeContext {
  const environment = overrides.environment ?? process.env.QA_ENV ?? 'local';
  const baseUrl = overrides.baseUrl ?? getBaseUrl();
  const credentials: RuntimeCredentials = {
    username: process.env.QA_USER,
    password: process.env.QA_PASSWORD,
  };
  return { environment, baseUrl, credentials };
}
