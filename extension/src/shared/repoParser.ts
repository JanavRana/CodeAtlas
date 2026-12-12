export interface RepoRef {
  owner: string;
  repo: string;
}

/**
 * Best-effort denylist of GitHub top-level routes that are not repository owners.
 * Treated explicitly as an incomplete denylist that will go stale as GitHub adds
 * new top-level routes; callers should not assume every non-listed first segment
 * guarantees a real repository without checking page/server results.
 */
export const RESERVED_FIRST_SEGMENTS: ReadonlySet<string> = new Set([
  'about',
  'account',
  'apps',
  'assets',
  'blog',
  'business',
  'careers',
  'codespaces',
  'collections',
  'contact',
  'copilot',
  'customer-stories',
  'dashboard',
  'dashboards',
  'discussions',
  'education',
  'enterprise',
  'events',
  'explore',
  'features',
  'gist',
  'gists',
  'images',
  'import',
  'issues',
  'join',
  'login',
  'logout',
  'marketplace',
  'mobile',
  'new',
  'notifications',
  'open-source',
  'organizations',
  'orgs',
  'password_reset',
  'pricing',
  'pulls',
  'raw',
  'readme',
  'releases',
  'resources',
  'search',
  'security',
  'sessions',
  'settings',
  'signup',
  'site',
  'solutions',
  'sponsors',
  'stars',
  'team',
  'topics',
  'trending',
  'users',
  'watching',
  'why-github',
]);

const OWNER_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const REPO_PATTERN = /^[a-zA-Z0-9._-]+$/;

/**
 * Parses a GitHub URL into a RepoRef (`{ owner, repo }`) if it points to a
 * repository page or repository sub-page, or returns `null` for non-repo pages.
 */
export function parseGitHubRepoUrl(input: string | URL): RepoRef | null {
  let url: URL;
  try {
    url = input instanceof URL ? input : new URL(input);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }
  if (url.hostname.toLowerCase() !== 'github.com') {
    return null;
  }

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    return null;
  }

  const [owner, repo] = segments;
  if (RESERVED_FIRST_SEGMENTS.has(owner.toLowerCase())) {
    return null;
  }
  if (!OWNER_PATTERN.test(owner)) {
    return null;
  }
  if (!REPO_PATTERN.test(repo) || repo === '.' || repo === '..') {
    return null;
  }

  return { owner, repo };
}

