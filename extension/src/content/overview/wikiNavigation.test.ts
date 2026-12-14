import { describe, expect, it } from 'vitest';
import type { WikiTopic } from '../../shared/types';
import {
  buildWikiTocTree,
  getAdjacentPageIndices,
  getPersistedOverviewPage,
  resolveInternalWikiTarget,
  updateOverviewPageMap,
} from './wikiNavigation';

const SAMPLE_TOPICS: WikiTopic[] = [
  { number: '1', title: 'Overview', depth: 0 },
  { number: '2', title: 'Getting Started', depth: 0 },
  { number: '2.1', title: 'Installation and Setup', depth: 1 },
  { number: '2.2', title: 'Basic Usage Examples', depth: 1 },
  { number: '3', title: 'API Reference', depth: 0 },
  { number: '3.1', title: 'HowLongToBeatService Class', depth: 1 },
];

describe('wikiNavigation', () => {
  it('builds hierarchical TOC tree preserving 0-based pageIndex values', () => {
    const tree = buildWikiTocTree(SAMPLE_TOPICS);
    expect(tree).toHaveLength(3);
    expect(tree[0]).toMatchObject({ pageIndex: 0, number: '1', title: 'Overview', children: [] });
    expect(tree[1]).toMatchObject({ pageIndex: 1, number: '2', title: 'Getting Started' });
    expect(tree[1].children).toHaveLength(2);
    expect(tree[1].children[0]).toMatchObject({ pageIndex: 2, number: '2.1' });
    expect(tree[1].children[1]).toMatchObject({ pageIndex: 3, number: '2.2' });
    expect(tree[2].children[0]).toMatchObject({ pageIndex: 5, number: '3.1' });
  });

  it('computes previous and next page indices cleanly across boundaries', () => {
    expect(getAdjacentPageIndices(0, 0)).toEqual({ prevIndex: null, nextIndex: null });
    expect(getAdjacentPageIndices(0, 1)).toEqual({ prevIndex: null, nextIndex: null });
    expect(getAdjacentPageIndices(0, 6)).toEqual({ prevIndex: null, nextIndex: 1 });
    expect(getAdjacentPageIndices(2, 6)).toEqual({ prevIndex: 1, nextIndex: 3 });
    expect(getAdjacentPageIndices(5, 6)).toEqual({ prevIndex: 4, nextIndex: null });
  });

  it('resolves hash numeric links, bare numeric links, slug links, and drifted section numbers', () => {
    // Hash numeric link
    expect(resolveInternalWikiTarget('#2.2', 'Basic Usage Examples', SAMPLE_TOPICS)).toBe(3);
    // Bare numeric link (without #)
    expect(resolveInternalWikiTarget('2.1', 'Installation and Setup', SAMPLE_TOPICS)).toBe(2);
    expect(resolveInternalWikiTarget('3', 'API Reference', SAMPLE_TOPICS)).toBe(4);
    // Number drift where label matches exact topic title
    expect(resolveInternalWikiTarget('#3.1', 'Installation and Setup', SAMPLE_TOPICS)).toBe(2);
    expect(resolveInternalWikiTarget('#2', 'API Reference', SAMPLE_TOPICS)).toBe(4);
    // Slug target
    expect(resolveInternalWikiTarget('#getting-started', 'Getting Started', SAMPLE_TOPICS)).toBe(1);
    // External URLs and repo file links return null
    expect(resolveInternalWikiTarget('https://github.com/facebook/react', 'react', SAMPLE_TOPICS)).toBeNull();
    expect(resolveInternalWikiTarget('javascript:alert(1)', 'xss', SAMPLE_TOPICS)).toBeNull();
    expect(resolveInternalWikiTarget('src/index.ts', 'src/index.ts', SAMPLE_TOPICS)).toBeNull();
  });

  it('persists and clamps last viewed page index case-insensitively per repo', () => {
    let map: Record<string, number> = {};
    expect(getPersistedOverviewPage(map, { owner: 'Facebook', repo: 'React' }, 10)).toBe(0);

    map = updateOverviewPageMap(map, { owner: 'Facebook', repo: 'React' }, 7);
    expect(getPersistedOverviewPage(map, { owner: 'facebook', repo: 'react' }, 10)).toBe(7);
    // Out-of-bounds persisted page index clamps to valid range when totalPages is known
    expect(getPersistedOverviewPage(map, { owner: 'facebook', repo: 'react' }, 4)).toBe(3);
  });
});

