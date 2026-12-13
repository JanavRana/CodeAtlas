import { MemoryStorageArea } from './contractStorage.ts';
import { StorageCache } from '../src/background/cache/storageCache.ts';
import { WikiIdbCache } from '../src/background/cache/wikiIdbCache.ts';
import { DeepWikiMcpProvider } from '../src/background/providers/deepwikiProvider.ts';
import { GitDiagramMcpProvider } from '../src/background/providers/gitdiagramProvider.ts';
import { indexedDB } from 'fake-indexeddb';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function run(): Promise<void> {
  const memoryStorage = new MemoryStorageArea();
  const wikiProvider = new DeepWikiMcpProvider({
    structureCache: new StorageCache({ storage: memoryStorage }),
    wikiCache: new WikiIdbCache({ idbFactory: indexedDB }),
  });
  const diagramProvider = new GitDiagramMcpProvider({
    cache: new StorageCache({ storage: memoryStorage }),
  });

  const checks: Array<{ name: string; pass: boolean; detail: string }> = [];

  // 1. DeepWiki structure on facebook/react
  const s1 = await wikiProvider.getStructure({ owner: 'facebook', repo: 'react' });
  checks.push({
    name: 'DeepWiki structure (facebook/react)',
    pass: s1.status === 'ready' && s1.data.length > 0,
    detail: s1.status === 'ready' ? `${s1.data.length} topics` : s1.status,
  });
  await sleep(1000);

  // 2. GitDiagram on facebook/react
  const d1 = await diagramProvider.getDiagram({ owner: 'facebook', repo: 'react' });
  checks.push({
    name: 'GitDiagram diagram (facebook/react)',
    pass: d1.status === 'ready' && d1.data.mermaid.length > 0,
    detail: d1.status === 'ready' ? `${d1.data.mermaid.length} chars mermaid` : d1.status,
  });
  await sleep(1000);

  // 3. DeepWiki ask on facebook/react
  const a1 = await wikiProvider.ask(
    { owner: 'facebook', repo: 'react' },
    'What is the role of react-reconciler?'
  );
  checks.push({
    name: 'DeepWiki ask (facebook/react)',
    pass: a1.status === 'ready' && a1.data.text.length > 0,
    detail: a1.status === 'ready' ? `${a1.data.text.length} chars` : a1.status,
  });
  await sleep(1000);

  // 4. DeepWiki not_available on unindexed repo
  const sMissing = await wikiProvider.getStructure({
    owner: 'sindresorhus',
    repo: 'is-odd',
  });
  checks.push({
    name: 'DeepWiki not_available (sindresorhus/is-odd)',
    pass: sMissing.status === 'not_available',
    detail: sMissing.status === 'not_available' ? sMissing.actionUrl : sMissing.status,
  });
  await sleep(1000);

  // 5. GitDiagram not_available on missing repo
  const dMissing = await diagramProvider.getDiagram({
    owner: 'sindresorhus',
    repo: 'is-odd',
  });
  checks.push({
    name: 'GitDiagram not_available (sindresorhus/is-odd)',
    pass: dMissing.status === 'not_available',
    detail: dMissing.status === 'not_available' ? dMissing.actionUrl : dMissing.status,
  });

  console.log('\n=== CodeAtlas Live Contract Summary ===');
  let failures = 0;
  for (const c of checks) {
    const icon = c.pass ? 'PASS' : 'FAIL';
    if (!c.pass) failures += 1;
    console.log(`[${icon}] ${c.name} -> ${c.detail}`);
  }
  if (failures > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

