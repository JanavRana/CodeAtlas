export type DiagramThemeMode = 'default' | 'dark';

export type GitDiagramTone =
  | 'toneNeutral'
  | 'toneBlue'
  | 'toneAmber'
  | 'toneMint'
  | 'toneRose'
  | 'toneIndigo'
  | 'toneTeal';

export interface DiagramNodeInfo {
  id: string;
  title: string;
  fileHint?: string;
  subgraphId?: string;
  tone: GitDiagramTone;
}

export interface DiagramSubgraphInfo {
  id: string;
  title: string;
  tone: GitDiagramTone;
}

export interface DiagramEdge {
  /** Global 0-based edge index matching Mermaid v12 `L_{source}_{target}_{index}` IDs. */
  index: number;
  id: string;
  source: string;
  target: string;
  label?: string;
}

export interface DiagramAdjacency {
  outgoing: ReadonlyMap<string, readonly DiagramEdge[]>;
  incoming: ReadonlyMap<string, readonly DiagramEdge[]>;
}

export interface HighlightSet {
  nodeIds: Set<string>;
  edgeIds: Set<string>;
}

export interface TransformDiagramOptions {
  theme: DiagramThemeMode;
  showAllLabels?: boolean;
}

export interface TransformedDiagram {
  source: string;
  nodes: Map<string, DiagramNodeInfo>;
  subgraphs: Map<string, DiagramSubgraphInfo>;
  edges: DiagramEdge[];
  edgeLabels: Map<string, string>;
  adjacency: DiagramAdjacency;
}

interface ToneStyleSpec {
  fill: string;
  stroke: string;
  text: string;
  subgraphFallbackFill: string;
  subgraphFallbackStroke: string;
  subgraphFill: string;
  subgraphStroke: string;
  subgraphText: string;
}

const VALID_TONES = new Set<GitDiagramTone>([
  'toneNeutral',
  'toneBlue',
  'toneAmber',
  'toneMint',
  'toneRose',
  'toneIndigo',
  'toneTeal',
]);

/**
 * Neutral, contrast-checked node and subgraph tone palettes aligned with CodeAtlas
 * light and dark window CSS variables.
 */
export const DIAGRAM_TONE_PALETTES: Record<DiagramThemeMode, Record<GitDiagramTone, ToneStyleSpec>> = {
  default: {
    toneNeutral: {
      fill: '#f6f8fa',
      stroke: '#afb8c1',
      text: '#1f2328',
      subgraphFallbackFill: '#f4f6f8',
      subgraphFallbackStroke: '#d0d7de',
      subgraphFill: 'rgba(140, 149, 159, 0.06)',
      subgraphStroke: '#d0d7de',
      subgraphText: '#59636e',
    },
    toneBlue: {
      fill: '#eef5ff',
      stroke: '#7fb3f5',
      text: '#1f2328',
      subgraphFallbackFill: '#f3f8ff',
      subgraphFallbackStroke: '#b6d4fe',
      subgraphFill: 'rgba(9, 105, 218, 0.045)',
      subgraphStroke: '#b6d4fe',
      subgraphText: '#0969da',
    },
    toneAmber: {
      fill: '#fff8eb',
      stroke: '#dfb05c',
      text: '#1f2328',
      subgraphFallbackFill: '#fffaf0',
      subgraphFallbackStroke: '#f0d599',
      subgraphFill: 'rgba(191, 135, 0, 0.05)',
      subgraphStroke: '#f0d599',
      subgraphText: '#9a6700',
    },
    toneMint: {
      fill: '#eefbf2',
      stroke: '#6cc48c',
      text: '#1f2328',
      subgraphFallbackFill: '#f3fcf6',
      subgraphFallbackStroke: '#a7e3bb',
      subgraphFill: 'rgba(26, 127, 55, 0.045)',
      subgraphStroke: '#a7e3bb',
      subgraphText: '#1a7f37',
    },
    toneRose: {
      fill: '#fff0f4',
      stroke: '#e08ca6',
      text: '#1f2328',
      subgraphFallbackFill: '#fff5f8',
      subgraphFallbackStroke: '#f5c2d1',
      subgraphFill: 'rgba(207, 34, 46, 0.045)',
      subgraphStroke: '#f5c2d1',
      subgraphText: '#bf3989',
    },
    toneIndigo: {
      fill: '#f3f1ff',
      stroke: '#a398f0',
      text: '#1f2328',
      subgraphFallbackFill: '#f7f5ff',
      subgraphFallbackStroke: '#d0c6fb',
      subgraphFill: 'rgba(130, 80, 223, 0.045)',
      subgraphStroke: '#d0c6fb',
      subgraphText: '#6639ba',
    },
    toneTeal: {
      fill: '#ecfafa',
      stroke: '#5ec2c6',
      text: '#1f2328',
      subgraphFallbackFill: '#f2fcfc',
      subgraphFallbackStroke: '#a6e3e5',
      subgraphFill: 'rgba(27, 124, 131, 0.045)',
      subgraphStroke: '#a6e3e5',
      subgraphText: '#1b7c83',
    },
  },
  dark: {
    toneNeutral: {
      fill: '#21262d',
      stroke: '#3d444d',
      text: '#e6edf3',
      subgraphFallbackFill: '#161b22',
      subgraphFallbackStroke: '#30363d',
      subgraphFill: 'rgba(110, 118, 129, 0.08)',
      subgraphStroke: '#30363d',
      subgraphText: '#9198a1',
    },
    toneBlue: {
      fill: '#1c2b45',
      stroke: '#3b6ea8',
      text: '#e6edf3',
      subgraphFallbackFill: '#141d2d',
      subgraphFallbackStroke: '#2b476b',
      subgraphFill: 'rgba(56, 139, 253, 0.08)',
      subgraphStroke: 'rgba(88, 166, 255, 0.30)',
      subgraphText: '#79c0ff',
    },
    toneAmber: {
      fill: '#2e2519',
      stroke: '#8a612c',
      text: '#e6edf3',
      subgraphFallbackFill: '#201a12',
      subgraphFallbackStroke: '#664a22',
      subgraphFill: 'rgba(210, 153, 34, 0.08)',
      subgraphStroke: 'rgba(210, 153, 34, 0.30)',
      subgraphText: '#e3b341',
    },
    toneMint: {
      fill: '#1b2e26',
      stroke: '#347d56',
      text: '#e6edf3',
      subgraphFallbackFill: '#13201b',
      subgraphFallbackStroke: '#285a3f',
      subgraphFill: 'rgba(63, 185, 80, 0.08)',
      subgraphStroke: 'rgba(63, 185, 80, 0.28)',
      subgraphText: '#7ee787',
    },
    toneRose: {
      fill: '#321f29',
      stroke: '#914361',
      text: '#e6edf3',
      subgraphFallbackFill: '#22151c',
      subgraphFallbackStroke: '#683148',
      subgraphFill: 'rgba(247, 120, 186, 0.08)',
      subgraphStroke: 'rgba(247, 120, 186, 0.28)',
      subgraphText: '#f778ba',
    },
    toneIndigo: {
      fill: '#242442',
      stroke: '#5a56a8',
      text: '#e6edf3',
      subgraphFallbackFill: '#18182b',
      subgraphFallbackStroke: '#413e7a',
      subgraphFill: 'rgba(137, 87, 229, 0.09)',
      subgraphStroke: 'rgba(163, 113, 247, 0.32)',
      subgraphText: '#bc8cff',
    },
    toneTeal: {
      fill: '#182e2f',
      stroke: '#2f787b',
      text: '#e6edf3',
      subgraphFallbackFill: '#122021',
      subgraphFallbackStroke: '#245759',
      subgraphFill: 'rgba(57, 197, 207, 0.08)',
      subgraphStroke: 'rgba(57, 197, 207, 0.28)',
      subgraphText: '#76e3ea',
    },
  },
};

function escapeHtmlForMermaidLabel(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function unescapeBasicHtml(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Splits a GitDiagram node label like `"React APIs<br/>[ReactClient.js]"` into
 * a plain title + optional file hint, and formats it with bold title + smaller
 * muted monospace file styling safe for Mermaid `securityLevel: 'strict'`.
 */
export function formatNodeLabelSource(rawLabel: string): {
  formatted: string;
  title: string;
  fileHint?: string;
} {
  const trimmed = rawLabel.trim();
  const fileMatch = trimmed.match(/^(.*?)(?:<br\s*\/?>|\n)\s*\[([^\]\n]+)\]\s*$/i);
  if (fileMatch) {
    const title = unescapeBasicHtml(fileMatch[1].trim());
    const fileHint = unescapeBasicHtml(fileMatch[2].trim());
    const safeTitle = escapeHtmlForMermaidLabel(title);
    const safeFile = escapeHtmlForMermaidLabel(fileHint);
    return {
      title,
      fileHint,
      formatted: `<b class='ca-node-title'>${safeTitle}</b><br/><code class='ca-node-file'>${safeFile}</code>`,
    };
  }

  // Handle labels with `<br/>` but without `[file]` brackets
  const cleanTitle = unescapeBasicHtml(trimmed.replace(/<br\s*\/?>/gi, ' ').trim());
  const safeTitle = escapeHtmlForMermaidLabel(cleanTitle);
  return {
    title: cleanTitle,
    formatted: `<b class='ca-node-title'>${safeTitle}</b>`,
  };
}

const SUBGRAPH_RE = /^\s*subgraph\s+([A-Za-z0-9_-]+)\s*(?:\["([\s\S]*?)"\]|\[([^\]]+)\])?\s*$/;
const CLASS_DEF_TONE_RE = /^\s*classDef\s+(tone(?:Neutral|Blue|Amber|Mint|Rose|Indigo|Teal))\b/i;
const CLASS_ASSIGN_RE = /^\s*class\s+([A-Za-z0-9_,\s-]+?)\s+([A-Za-z0-9_-]+)\s*;?\s*$/;

// Node declaration wrappers ordered from most specific (multi-char delimiters) to single-char.
const NODE_DEF_RE =
  /^(\s*)([A-Za-z0-9_-]+)(\(\("|"\)\)|\(\(|\[\/|\[\\|\[\[|\(\[|\{\{|\["|\("|\[|\(|\{)([\s\S]*?)("\)\)|"\)|"\]|\/\]|\\\]|\]\]|\]\)|\}\}|\)\)|\]|\)|\})(\s*;?\s*)$/;

// Edge pattern covering standard Mermaid flowchart arrows (`-->`, `-.->`, `==>`, `---`, `<-->`, etc.)
// supporting optional `|label|` syntax and optional quoted labels.
const PIPE_EDGE_RE =
  /^(\s*)([A-Za-z0-9_-]+)\s*(<--?>|<-\.->|<==>|-->|-\.->|==>|---|-\.-|===|--o|--x|o--o|x--x)\s*(?:\|\s*(?:"([^"]*)"|'([^']*)'|([^|]+?))\s*\|\s*)?([A-Za-z0-9_-]+)\s*;?\s*$/;

// Inline label syntax fallback: `A -- text --> B`, `A -. text .-> B`, `A == text ==> B`
const INLINE_EDGE_RE =
  /^(\s*)([A-Za-z0-9_-]+)\s*(?:--\s+([^->\n]+?)\s+(-->|---)|-\.\s+([^\n]+?)\s+(\.->|\.-)|==\s+([^=>\n]+?)\s+(==>|===))\s*([A-Za-z0-9_-]+)\s*;?\s*$/;

function normalizeInlineArrow(startToken: string): string {
  if (startToken === '.->' || startToken === '.-') return startToken === '.->' ? '-.->' : '-.-';
  return startToken;
}

function stripSurroundingQuotes(text: string): string {
  const trimmed = text.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getSubgraphToneClass(tone: GitDiagramTone): string {
  return `subgraph_${tone}`;
}

export function buildDiagramAdjacency(edges: readonly DiagramEdge[]): DiagramAdjacency {
  const outgoing = new Map<string, DiagramEdge[]>();
  const incoming = new Map<string, DiagramEdge[]>();

  for (const edge of edges) {
    let outList = outgoing.get(edge.source);
    if (!outList) {
      outList = [];
      outgoing.set(edge.source, outList);
    }
    outList.push(edge);

    let inList = incoming.get(edge.target);
    if (!inList) {
      inList = [];
      incoming.set(edge.target, inList);
    }
    inList.push(edge);
  }

  return { outgoing, incoming };
}

/** Direct neighbors + incoming/outgoing edges for hover highlight. */
export function getDirectHighlight(adjacency: DiagramAdjacency, nodeId: string): HighlightSet {
  const nodeIds = new Set<string>([nodeId]);
  const edgeIds = new Set<string>();

  for (const edge of adjacency.outgoing.get(nodeId) ?? []) {
    edgeIds.add(edge.id);
    nodeIds.add(edge.target);
  }
  for (const edge of adjacency.incoming.get(nodeId) ?? []) {
    edgeIds.add(edge.id);
    nodeIds.add(edge.source);
  }

  return { nodeIds, edgeIds };
}

/** Full upstream + downstream BFS subgraph for pinned node highlight. */
export function getPathHighlight(adjacency: DiagramAdjacency, nodeId: string): HighlightSet {
  const nodeIds = new Set<string>([nodeId]);
  const edgeIds = new Set<string>();

  // Upstream traversal (follow incoming edges)
  const upQueue: string[] = [nodeId];
  const upVisited = new Set<string>([nodeId]);
  while (upQueue.length > 0) {
    const curr = upQueue.shift()!;
    for (const edge of adjacency.incoming.get(curr) ?? []) {
      edgeIds.add(edge.id);
      nodeIds.add(edge.source);
      if (!upVisited.has(edge.source)) {
        upVisited.add(edge.source);
        upQueue.push(edge.source);
      }
    }
  }

  // Downstream traversal (follow outgoing edges)
  const downQueue: string[] = [nodeId];
  const downVisited = new Set<string>([nodeId]);
  while (downQueue.length > 0) {
    const curr = downQueue.shift()!;
    for (const edge of adjacency.outgoing.get(curr) ?? []) {
      edgeIds.add(edge.id);
      nodeIds.add(edge.target);
      if (!downVisited.has(edge.target)) {
        downVisited.add(edge.target);
        downQueue.push(edge.target);
      }
    }
  }

  return { nodeIds, edgeIds };
}

/**
 * Transforms GitDiagram Mermaid source for CodeAtlas:
 * 1) Formats node labels (`"Title<br/>[file]"` -> bold title + muted monospace file)
 * 2) Replaces `classDef tone*` rules with light/dark neutral palettes & styles subgraphs
 * 3) Strips edge labels into `edgeLabels` map unless `showAllLabels` is true
 * 4) Builds parsed `nodes`, `subgraphs`, `edges`, and `adjacency`.
 */
export function transformGitDiagramMermaid(
  rawSource: string,
  options: TransformDiagramOptions
): TransformedDiagram {
  const { theme, showAllLabels = false } = options;
  const palette = DIAGRAM_TONE_PALETTES[theme];
  const nodes = new Map<string, DiagramNodeInfo>();
  const subgraphs = new Map<string, DiagramSubgraphInfo>();
  const edges: DiagramEdge[] = [];
  const edgeLabels = new Map<string, string>();
  const subgraphStack: string[] = [];
  const nodeTones = new Map<string, GitDiagramTone>();
  const outLines: string[] = [];

  for (const line of rawSource.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      outLines.push('');
      continue;
    }

    if (/^end\s*;?$/i.test(trimmed)) {
      subgraphStack.pop();
      outLines.push(line);
      continue;
    }

    const sgMatch = line.match(SUBGRAPH_RE);
    if (sgMatch) {
      const sgId = sgMatch[1];
      const origTitle = (sgMatch[2] ?? sgMatch[3] ?? sgId).trim();
      subgraphStack.push(sgId);
      subgraphs.set(sgId, {
        id: sgId,
        title: origTitle,
        tone: 'toneNeutral',
      });
      const upperTitle = escapeHtmlForMermaidLabel(unescapeBasicHtml(origTitle).toUpperCase());
      outLines.push(`${line.slice(0, line.indexOf('subgraph'))}subgraph ${sgId}["${upperTitle}"]`);
      continue;
    }

    // Replace original GitDiagram classDef tone* lines; we emit our themed ones at the bottom.
    if (CLASS_DEF_TONE_RE.test(line)) {
      continue;
    }

    const classAssignMatch = line.match(CLASS_ASSIGN_RE);
    if (classAssignMatch) {
      const ids = classAssignMatch[1]
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      const className = classAssignMatch[2] as GitDiagramTone;
      if (VALID_TONES.has(className)) {
        for (const id of ids) {
          nodeTones.set(id, className);
          const existingNode = nodes.get(id);
          if (existingNode) {
            existingNode.tone = className;
          }
        }
      }
      outLines.push(line);
      continue;
    }

    // Parse pipe-labeled or plain edges before checking node declarations.
    const pipeEdge = line.match(PIPE_EDGE_RE);
    if (pipeEdge) {
      const [, indent, source, arrow, qDouble, qSingle, unquoted, target] = pipeEdge;
      const rawEdgeLabel = qDouble ?? qSingle ?? unquoted;
      const label = rawEdgeLabel !== undefined ? stripSurroundingQuotes(rawEdgeLabel) : undefined;
      const index = edges.length;
      const edgeId = `L_${source}_${target}_${index}`;
      edges.push({ index, id: edgeId, source, target, ...(label ? { label } : {}) });
      if (label) {
        edgeLabels.set(edgeId, label);
      }

      if (showAllLabels && label) {
        const escapedLabel = label.replace(/"/g, "'");
        outLines.push(`${indent}${source} ${arrow}|"${escapedLabel}"| ${target}`);
      } else {
        outLines.push(`${indent}${source} ${arrow} ${target}`);
      }
      continue;
    }

    const inlineEdge = line.match(INLINE_EDGE_RE);
    if (inlineEdge) {
      const [, indent, source, l1, a1, l2, a2, l3, a3, target] = inlineEdge;
      const rawEdgeLabel = l1 ?? l2 ?? l3;
      const arrow = normalizeInlineArrow(a1 ?? a2 ?? a3 ?? '-->');
      const label = rawEdgeLabel ? stripSurroundingQuotes(rawEdgeLabel) : undefined;
      const index = edges.length;
      const edgeId = `L_${source}_${target}_${index}`;
      edges.push({ index, id: edgeId, source, target, ...(label ? { label } : {}) });
      if (label) {
        edgeLabels.set(edgeId, label);
      }

      if (showAllLabels && label) {
        const escapedLabel = label.replace(/"/g, "'");
        outLines.push(`${indent}${source} ${arrow}|"${escapedLabel}"| ${target}`);
      } else {
        outLines.push(`${indent}${source} ${arrow} ${target}`);
      }
      continue;
    }

    const nodeMatch = line.match(NODE_DEF_RE);
    if (nodeMatch && !/^\s*(click|style|linkStyle|classDef|class|subgraph|flowchart|graph)\b/i.test(line)) {
      const [, indent, nodeId, openDelim, innerRaw, closeDelim, suffix] = nodeMatch;
      const rawLabel =
        openDelim.endsWith('"') || closeDelim.startsWith('"')
          ? innerRaw
          : innerRaw.replace(/^"(.*)"$/, '$1');
      const { formatted, title, fileHint } = formatNodeLabelSource(rawLabel);

      const currentSg = subgraphStack.length > 0 ? subgraphStack[subgraphStack.length - 1] : undefined;
      nodes.set(nodeId, {
        id: nodeId,
        title,
        ...(fileHint ? { fileHint } : {}),
        ...(currentSg ? { subgraphId: currentSg } : {}),
        tone: nodeTones.get(nodeId) ?? 'toneNeutral',
      });

      const quotedOpen = openDelim.endsWith('"') ? openDelim : `${openDelim}"`;
      const quotedClose = closeDelim.startsWith('"') ? closeDelim : `"${closeDelim}`;
      outLines.push(`${indent}${nodeId}${quotedOpen}${formatted}${quotedClose}${suffix}`);
      continue;
    }

    outLines.push(line);
  }

  // Determine each subgraph's dominant tone from member nodes.
  const sgToneCounts = new Map<string, Map<GitDiagramTone, number>>();
  for (const node of nodes.values()) {
    if (!node.subgraphId) continue;
    const tone = nodeTones.get(node.id) ?? node.tone;
    let counts = sgToneCounts.get(node.subgraphId);
    if (!counts) {
      counts = new Map();
      sgToneCounts.set(node.subgraphId, counts);
    }
    counts.set(tone, (counts.get(tone) ?? 0) + 1);
  }

  for (const [sgId, sg] of subgraphs.entries()) {
    const counts = sgToneCounts.get(sgId);
    if (!counts) continue;
    let bestTone: GitDiagramTone = 'toneNeutral';
    let bestCount = -1;
    for (const [tone, count] of counts.entries()) {
      if (count > bestCount) {
        bestCount = count;
        bestTone = tone;
      }
    }
    sg.tone = bestTone;
  }

  // Emit themed classDef tone* and subgraph_* definitions
  const classLines: string[] = [];
  for (const tone of VALID_TONES) {
    const spec = palette[tone];
    classLines.push(
      `classDef ${tone} fill:${spec.fill},stroke:${spec.stroke},stroke-width:1.25px,color:${spec.text}`
    );
  }
  for (const tone of VALID_TONES) {
    const spec = palette[tone];
    classLines.push(
      `classDef ${getSubgraphToneClass(tone)} fill:${spec.subgraphFallbackFill},stroke:${spec.subgraphFallbackStroke},stroke-width:1px,color:${spec.subgraphText}`
    );
  }
  for (const [sgId, sg] of subgraphs.entries()) {
    classLines.push(`class ${sgId} ${getSubgraphToneClass(sg.tone)}`);
  }

  const body = outLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const fullSource = classLines.length > 0 ? `${body}\n\n${classLines.join('\n')}` : body;

  return {
    source: fullSource,
    nodes,
    subgraphs,
    edges,
    edgeLabels,
    adjacency: buildDiagramAdjacency(edges),
  };
}

/**
 * Generates Mermaid `themeCSS` embedded directly into the generated SVG `<style>` block
 * so node cards, file hints, subgraph boxes, rounded corners, and edges look crisp inside
 * the extension AND in downloaded standalone `.svg` files.
 */
export function buildMermaidThemeCss(theme: DiagramThemeMode): string {
  const isDark = theme === 'dark';
  const fileColor = isDark ? '#9198a1' : '#59636e';
  const lineColor = isDark ? '#6e7681' : '#8c959f';
  const edgeLabelBg = isDark ? '#0d1117' : '#ffffff';
  const edgeLabelText = isDark ? '#e6edf3' : '#1f2328';
  const shadowColor = isDark ? 'rgba(0, 0, 0, 0.35)' : 'rgba(31, 35, 40, 0.08)';
  const palette = DIAGRAM_TONE_PALETTES[theme];
  const subgraphToneCss = Array.from(VALID_TONES)
    .map((tone) => {
      const spec = palette[tone];
      const cls = getSubgraphToneClass(tone);
      return `
    .cluster.${cls} rect {
      fill: ${spec.subgraphFill} !important;
      stroke: ${spec.subgraphStroke} !important;
    }
    .cluster.${cls} .cluster-label span, .cluster.${cls} .cluster-label .nodeLabel {
      color: ${spec.subgraphText} !important;
      fill: ${spec.subgraphText} !important;
    }`;
    })
    .join('\n');

  return `
    .node rect, .node circle, .node ellipse, .node polygon, .node path {
      rx: 8px;
      ry: 8px;
      filter: drop-shadow(0 2px 6px ${shadowColor});
    }
    .node .label, .node .nodeLabel {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
      font-size: 14px;
      line-height: 1.35;
    }
    .ca-node-title {
      font-weight: 600;
      font-size: 14px;
      letter-spacing: -0.01em;
    }
    .ca-node-file {
      display: inline-block;
      margin-top: 2px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11.5px;
      font-weight: 400;
      color: ${fileColor};
    }
    .cluster rect {
      rx: 12px !important;
      ry: 12px !important;
    }
    .cluster .cluster-label .nodeLabel, .cluster .cluster-label span {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
      font-size: 11px !important;
      font-weight: 600 !important;
      letter-spacing: 0.06em !important;
      text-transform: uppercase;
    }
    ${subgraphToneCss}
    .flowchart-link {
      stroke: ${lineColor};
      stroke-width: 1.5px;
    }
    marker path.arrowMarkerPath, .marker {
      fill: ${lineColor};
      stroke: ${lineColor};
    }
    .edgeLabel {
      background-color: transparent !important;
      color: ${edgeLabelText} !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
      font-size: 11.5px !important;
    }
    .edgeLabel rect {
      fill: ${edgeLabelBg} !important;
      opacity: 0.92 !important;
      rx: 4px;
      ry: 4px;
    }
    .edgeLabel .labelBkg {
      background-color: ${edgeLabelBg} !important;
      padding: 1px 5px;
      border-radius: 4px;
    }
  `.trim();
}

export function getMermaidRenderConfig(theme: DiagramThemeMode) {
  const isDark = theme === 'dark';
  return {
    theme: 'base' as const,
    look: 'classic' as const,
    htmlLabels: true,
    themeVariables: {
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif',
      fontSize: '14px',
      background: isDark ? '#0d1117' : '#ffffff',
      primaryColor: DIAGRAM_TONE_PALETTES[theme].toneNeutral.fill,
      primaryBorderColor: DIAGRAM_TONE_PALETTES[theme].toneNeutral.stroke,
      primaryTextColor: isDark ? '#e6edf3' : '#1f2328',
      lineColor: isDark ? '#6e7681' : '#8c959f',
      secondaryColor: DIAGRAM_TONE_PALETTES[theme].toneBlue.fill,
      tertiaryColor: DIAGRAM_TONE_PALETTES[theme].toneIndigo.fill,
      edgeLabelBackground: isDark ? '#0d1117' : '#ffffff',
      clusterBkg: DIAGRAM_TONE_PALETTES[theme].toneNeutral.subgraphFill,
      clusterBorder: DIAGRAM_TONE_PALETTES[theme].toneNeutral.subgraphStroke,
    },
    flowchart: {
      wrappingWidth: 200,
      curve: 'rounded' as const,
      nodeSpacing: 22,
      rankSpacing: 26,
      padding: 10,
      diagramPadding: 10,
      subGraphTitleMargin: { top: 6, bottom: 5 },
    },
    themeCSS: buildMermaidThemeCss(theme),
  };
}
