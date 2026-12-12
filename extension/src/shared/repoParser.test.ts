import { describe, expect, it } from 'vitest';
import { parseGitHubRepoUrl } from './repoParser';

describe('parseGitHubRepoUrl', () => {
  it('parses standard repository root URLs', () => {
    expect(parseGitHubRepoUrl('https://github.com/facebook/react')).toEqual({
      owner: 'facebook',
      repo: 'react',
    });
    expect(parseGitHubRepoUrl(new URL('https://github.com/JanavRana/CodeAtlas'))).toEqual({
      owner: 'JanavRana',
      repo: 'CodeAtlas',
    });
  });

  it('parses repository sub-pages including branches with slashes', () => {
    expect(
      parseGitHubRepoUrl('https://github.com/owner/repo/tree/branch/with/slashes')
    ).toEqual({ owner: 'owner', repo: 'repo' });
    expect(
      parseGitHubRepoUrl('https://github.com/facebook/react/blob/main/packages/react/index.js')
    ).toEqual({ owner: 'facebook', repo: 'react' });
    expect(parseGitHubRepoUrl('https://github.com/facebook/react/issues/12345')).toEqual({
      owner: 'facebook',
      repo: 'react',
    });
    expect(parseGitHubRepoUrl('https://github.com/facebook/react/settings')).toEqual({
      owner: 'facebook',
      repo: 'react',
    });
  });

  it('handles repo names containing dots, hyphens, and underscores', () => {
    expect(parseGitHubRepoUrl('https://github.com/vercel/next.js')).toEqual({
      owner: 'vercel',
      repo: 'next.js',
    });
    expect(parseGitHubRepoUrl('https://github.com/my-org/my_repo-v2.0/pulls')).toEqual({
      owner: 'my-org',
      repo: 'my_repo-v2.0',
    });
  });

  it('handles trailing slashes, query strings, and hash fragments', () => {
    expect(
      parseGitHubRepoUrl('https://github.com/Deadlock-too/howlongtobeat-ts/?tab=readme-ov-file#install')
    ).toEqual({
      owner: 'Deadlock-too',
      repo: 'howlongtobeat-ts',
    });
    expect(parseGitHubRepoUrl('https://github.com/facebook/react/')).toEqual({
      owner: 'facebook',
      repo: 'react',
    });
  });

  it('returns null for GitHub root, user profile, and org pages', () => {
    expect(parseGitHubRepoUrl('https://github.com/')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/facebook')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/facebook/')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/facebook?tab=repositories')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/orgs/facebook/repositories')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/users/octocat/projects')).toBeNull();
  });

  it('returns null for reserved non-repo first segments', () => {
    const nonRepoUrls = [
      'https://github.com/settings/profile',
      'https://github.com/settings/tokens',
      'https://github.com/marketplace/actions',
      'https://github.com/search?q=codeatlas',
      'https://github.com/search/code',
      'https://github.com/notifications/subscriptions',
      'https://github.com/dashboard',
      'https://github.com/explore',
      'https://github.com/topics/typescript',
      'https://github.com/collections/clean-code',
      'https://github.com/sponsors/sindresorhus',
      'https://github.com/features/copilot',
      'https://github.com/apps/dependabot',
      'https://github.com/codespaces/new',
      'https://github.com/login/device',
    ];
    for (const url of nonRepoUrls) {
      expect(parseGitHubRepoUrl(url)).toBeNull();
    }
  });

  it('returns null for non-github hosts, invalid URLs, and dot segments', () => {
    expect(parseGitHubRepoUrl('not-a-url')).toBeNull();
    expect(parseGitHubRepoUrl('https://gist.github.com/octocat/123')).toBeNull();
    expect(parseGitHubRepoUrl('https://gitlab.com/owner/repo')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/owner/.')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/owner/..')).toBeNull();
    expect(parseGitHubRepoUrl('https://github.com/-bad/repo')).toBeNull();
  });
});

