import { exists, readJson } from './file-utils';
import { sitesPath, toRepoRelative } from './paths';

// The framework's original application is the *default site*: it has no entry here, and its page
// objects and components sit directly in src/pom/pages and src/pom/components. Every further website
// is an entry in src/pom/sites.json and keeps its own in a subfolder named after it
// (src/pom/pages/<site>, src/pom/components/<site>). Screens are matched by name, so without that
// separation a second website's /cart would be merged into the first one's CartComponent.

export interface SiteConfig {
  /** Where the site's recordings start and its generated specs log in. Committed: no secrets. */
  baseUrl: string;
  /** Default user profile in local.config.json. Omitted: the profile named after the site. */
  user?: string;
}

export interface ResolvedSite {
  name: string;
  baseUrl: string;
  user: string;
}

// A site name is also a folder name and part of an environment variable.
const SITE_NAME = /^[a-z][a-z0-9-]*$/;

export async function loadSites(): Promise<ResolvedSite[]> {
  const filePath = sitesPath();
  if (!(await exists(filePath))) return [];
  const raw = await readJson<Record<string, Partial<SiteConfig> | null>>(filePath);
  return Object.entries(raw).map(([name, config]) => {
    if (!SITE_NAME.test(name) || !config?.baseUrl || !URL.canParse(config.baseUrl)) {
      throw new Error(
        `${toRepoRelative(filePath)}: "${name}" must be a lower-case name (letters, digits, "-") ` +
          'with a full "baseUrl", e.g. { "eventhub": { "baseUrl": "https://example.com/" } }.',
      );
    }
    return { name, baseUrl: config.baseUrl, user: config.user ?? name };
  });
}

export async function siteByName(name: string): Promise<ResolvedSite> {
  const sites = await loadSites();
  const site = sites.find((candidate) => candidate.name === name);
  if (site) return site;
  throw new Error(
    `Site "${name}" is not in ${toRepoRelative(sitesPath())}. ` +
      `Available sites: ${sites.map((s) => s.name).join(', ') || '(none)'}.`,
  );
}

/**
 * The folder a POM file is in under pages/ or components/, i.e. its site; undefined for the default
 * site. `file` is relative to the POM root (src/pom).
 */
export function siteOfPomFile(file: string): string | undefined {
  return /^(?:pages|components)\/([^/]+)\//.exec(file.replace(/\\/g, '/'))?.[1];
}

/** The site that owns `url`, by host. Undefined: the default site. */
export async function siteForUrl(url: string): Promise<ResolvedSite | undefined> {
  if (!URL.canParse(url)) return undefined;
  const { host } = new URL(url);
  return (await loadSites()).find((site) => new URL(site.baseUrl).host === host);
}

/**
 * The site a command records, from `--site` and/or `--url`. `convert` later derives the site from the
 * recorded URL alone, so the two disagreeing would file the recording under the wrong site.
 */
export async function resolveRequestedSite(params: {
  site?: string;
  url?: string;
}): Promise<ResolvedSite | undefined> {
  const fromUrl = params.url ? await siteForUrl(params.url) : undefined;
  if (!params.site) return fromUrl;
  const site = await siteByName(params.site);
  if (params.url && fromUrl?.name !== site.name) {
    throw new Error(`--url ${params.url} is not on the "${site.name}" site (${site.baseUrl}).`);
  }
  return site;
}

/** `QA_EVENTHUB_USER` for ('eventhub', 'USER'): a site's own runtime overrides. */
export function siteEnv(site: string, name: 'BASE_URL' | 'USER' | 'PASSWORD'): string | undefined {
  return process.env[`QA_${site.toUpperCase().replace(/-/g, '_')}_${name}`]?.trim() || undefined;
}
