import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractAndStripMermaidClicks } from './mermaidClicks';
import {
  DIAGRAM_TONE_PALETTES,
  buildDiagramAdjacency,
  formatNodeLabelSource,
  getDirectHighlight,
  getPathHighlight,
  transformGitDiagramMermaid,
} from './mermaidTransform';

function loadDiagramMermaid(fixtureFile: string): string {
  const url = new URL(
    `../../../../spikes/fixtures/gitdiagram/${fixtureFile}`,
    import.meta.url
  );
  const raw = JSON.parse(readFileSync(url, 'utf8')) as {
    response: { _meta: { 'com.gitdiagram/diagram': { mermaid: string } } };
  };
  return raw.response._meta['com.gitdiagram/diagram'].mermaid;
}

describe('mermaidTransform', () => {
  it('formats Title<br/>[file] node labels with bold title and muted monospace file', () => {
    const withFile = formatNodeLabelSource('React APIs<br/>[ReactClient.js]');
    expect(withFile.title).toBe('React APIs');
    expect(withFile.fileHint).toBe('ReactClient.js');
    expect(withFile.formatted).toBe(
      "<b class='ca-node-title'>React APIs</b><br/><code class='ca-node-file'>ReactClient.js</code>"
    );

    const noFile = formatNodeLabelSource('Reconciler');
    expect(noFile.title).toBe('Reconciler');
    expect(noFile.fileHint).toBeUndefined();
    expect(noFile.formatted).toBe("<b class='ca-node-title'>Reconciler</b>");

    const xss = formatNodeLabelSource('Auth <Guard><br/>[a"b&c.ts]');
    expect(xss.formatted).toContain('&lt;Guard&gt;');
    expect(xss.formatted).toContain('a&quot;b&amp;c.ts');
  });

  it('transforms facebook/react fixture in dark & light themes, strips edge labels by default, and preserves edge map', () => {
    const raw = loadDiagramMermaid('get_repository_diagram__facebook__react.json');
    const { cleanSource } = extractAndStripMermaidClicks(raw, {
      owner: 'facebook',
      repo: 'react',
    });

    const dark = transformGitDiagramMermaid(cleanSource, { theme: 'dark', showAllLabels: false });

    // Formatted labels
    expect(dark.source).toContain(
      `node_react["<b class='ca-node-title'>React APIs</b><br/><code class='ca-node-file'>ReactClient.js</code>"]`
    );
    expect(dark.source).toContain(
      `node_app(("<b class='ca-node-title'>Application</b>"))`
    );

    // Uppercase subgraph headers & inferred tone styling
    expect(dark.source).toContain('subgraph group_ui["REACT UI RUNTIME"]');
    expect(dark.source).toContain('class group_ui subgraph_toneBlue');
    expect(dark.source).toContain('class group_compiler subgraph_toneMint');
    expect(dark.source).toContain('class group_devtools subgraph_toneRose');

    // Theme-specific palettes replaced original harsh pastel classDefs
    expect(dark.source).toContain(`fill:${DIAGRAM_TONE_PALETTES.dark.toneBlue.fill}`);
    expect(dark.source).not.toContain('#dbeafe');

    // Edge labels stripped from layout by default, preserved in map
    expect(dark.edges.length).toBe(12);
    expect(dark.edgeLabels.size).toBe(12);
    expect(dark.edgeLabels.get('L_node_app_node_react_0')).toBe('uses APIs');
    expect(dark.source).not.toContain('|"uses APIs"|');
    expect(dark.source).toContain('node_app --> node_react');

    // Light theme palette + Show All Labels mode
    const lightWithLabels = transformGitDiagramMermaid(cleanSource, {
      theme: 'default',
      showAllLabels: true,
    });
    expect(lightWithLabels.source).toContain(`fill:${DIAGRAM_TONE_PALETTES.default.toneBlue.fill}`);
    expect(lightWithLabels.source).toContain('node_app -->|"uses APIs"| node_react');
  });

  it('parses nodes, subgraphs, and edges accurately on CodeAtlas and linux fixtures', () => {
    const codeatlasRaw = loadDiagramMermaid(
      'get_repository_diagram__JanavRana__CodeAtlas__post-generation.json'
    );
    const { cleanSource: caClean } = extractAndStripMermaidClicks(codeatlasRaw, {
      owner: 'JanavRana',
      repo: 'CodeAtlas',
    });
    const caResult = transformGitDiagramMermaid(caClean, { theme: 'default' });
    expect(caResult.nodes.get('node_codeatlas_readme')).toEqual({
      id: 'node_codeatlas_readme',
      title: 'CodeAtlas README',
      fileHint: 'README.md',
      tone: 'toneTeal',
    });
    expect(caResult.edges).toHaveLength(0);

    const linuxRaw = loadDiagramMermaid('get_repository_diagram__torvalds__linux.json');
    const { cleanSource: linuxClean } = extractAndStripMermaidClicks(linuxRaw, {
      owner: 'torvalds',
      repo: 'linux',
    });
    const linuxResult = transformGitDiagramMermaid(linuxClean, { theme: 'dark' });
    expect(linuxResult.nodes.size).toBe(30);
    expect(linuxResult.subgraphs.size).toBe(5);
    expect(linuxResult.edges).toHaveLength(19);
    expect(linuxResult.edgeLabels.size).toBe(19);
  });

  it('computes direct neighbor highlights and full upstream/downstream BFS paths cleanly', () => {
    const edges = [
      { index: 0, id: 'L_A_B_0', source: 'A', target: 'B', label: 'a-to-b' },
      { index: 1, id: 'L_B_C_1', source: 'B', target: 'C', label: 'b-to-c' },
      { index: 2, id: 'L_C_D_2', source: 'C', target: 'D', label: 'c-to-d' },
      { index: 3, id: 'L_D_B_3', source: 'D', target: 'B', label: 'cycle-back' },
      { index: 4, id: 'L_X_Y_4', source: 'X', target: 'Y', label: 'unrelated' },
    ];
    const adj = buildDiagramAdjacency(edges);

    // Hover on C highlights B -> C and C -> D only
    const directC = getDirectHighlight(adj, 'C');
    expect([...directC.nodeIds].sort()).toEqual(['B', 'C', 'D']);
    expect([...directC.edgeIds].sort()).toEqual(['L_B_C_1', 'L_C_D_2']);

    // Pin on C traces upstream (A -> B -> C, plus D->B cycle edge) and downstream (C -> D -> B)
    const pathC = getPathHighlight(adj, 'C');
    expect([...pathC.nodeIds].sort()).toEqual(['A', 'B', 'C', 'D']);
    expect([...pathC.edgeIds].sort()).toEqual(['L_A_B_0', 'L_B_C_1', 'L_C_D_2', 'L_D_B_3']);
    expect(pathC.nodeIds.has('X')).toBe(false);
    expect(pathC.nodeIds.has('Y')).toBe(false);
  });
});

