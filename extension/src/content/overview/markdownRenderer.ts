import DOMPurify from 'dompurify';
import { Marked, Renderer, type Tokens } from 'marked';
import type { WikiTopic } from '../../shared/types';
import { resolveInternalWikiTarget, slugifyHeading } from './wikiNavigation';

export interface RenderedMarkdownResult {
  html: string;
  mermaidBlocks: string[];
  codeBlocks: string[];
}

export interface RenderWikiMarkdownOptions {
  pageTitle?: string;
}

function normalizeHeadingCompare(text: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Removes a redundant leading `# Heading` from DeepWiki page bodies when it
 * matches (or near-matches, e.g. 1-word typo) the page title already rendered
 * in the Overview header.
 */
export function stripDuplicateLeadingHeading(
  markdown: string,
  pageTitle?: string
): string {
  if (!pageTitle) return markdown;
  const trimmed = markdown.trimStart();
  const match = trimmed.match(/^#\s+([^\r\n]+)(?:\r?\n|$)/);
  if (!match) return markdown;

  const normHeading = normalizeHeadingCompare(match[1]);
  const normTitle = normalizeHeadingCompare(pageTitle);
  if (!normHeading || !normTitle) return markdown;

  let isMatch = normHeading === normTitle;
  if (!isMatch) {
    const headingWords = normHeading.split(' ');
    const titleWords = new Set(normTitle.split(' '));
    const shared = headingWords.filter((w) => titleWords.has(w)).length;
    if (shared / Math.max(headingWords.length, titleWords.size) >= 0.7) {
      isMatch = true;
    }
  }

  if (!isMatch) return markdown;
  return trimmed.slice(match[0].length).replace(/^\r?\n+/, '');
}

const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'strong',
  'em',
  'del',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'a',
  'details',
  'summary',
  'div',
  'span',
  'button',
];

const ALLOWED_ATTR = [
  'href',
  'target',
  'rel',
  'title',
  'type',
  'class',
  'data-ca-wiki-page',
  'data-ca-anchor',
  'data-ca-mermaid-idx',
  'data-ca-copy-idx',
  'data-ca-heading',
];

const FORBID_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'svg',
  'math',
  'img',
  'video',
  'audio',
  'source',
  'form',
  'input',
  'textarea',
  'select',
  'option',
  'link',
  'meta',
  'base',
];

const FORBID_ATTR = ['style', 'srcdoc', 'src'];

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Validates external URLs: strictly http: or https: only.
 * Rejects javascript:, data:, vbscript:, file:, blob:, protocol-relative //, and malformed URLs.
 */
export function isAllowedHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('//')) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  return parsed.toString();
}

function stripInlineTags(text: string): string {
  return text.replace(/<[^>]*>/g, '').trim();
}

function extractPlainTextFromTokens(tokens: Tokens.Generic[] | undefined): string {
  if (!tokens) return '';
  let out = '';
  for (const tok of tokens) {
    if ('tokens' in tok && Array.isArray(tok.tokens)) {
      out += extractPlainTextFromTokens(tok.tokens as Tokens.Generic[]);
    } else if ('text' in tok && typeof tok.text === 'string') {
      out += tok.text;
    } else if ('raw' in tok && typeof tok.raw === 'string') {
      out += tok.raw;
    }
  }
  return out;
}

interface DetailsBlock {
  start: number;
  end: number;
  summary: string;
  body: string;
}

/**
 * Finds outer balanced `<details>...</details>` ranges outside fenced code blocks.
 * Any unclosed or nested `<details>` is handled safely without backtracking regexes.
 */
function findTopLevelDetailsOutsideCode(source: string): DetailsBlock[] {
  const blocks: DetailsBlock[] = [];
  const lines = source.split(/(\r?\n)/);

  // Track character offsets of code vs non-code regions
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let offset = 0;
  const proseSpans: Array<{ start: number; end: number }> = [];
  let spanStart = 0;

  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const eol = lines[i + 1] ?? '';
    const trimmed = line.trimStart();
    const openMatch = trimmed.match(/^(`{3,}|~{3,})/);

    if (fenceChar === null) {
      if (openMatch) {
        if (offset > spanStart) {
          proseSpans.push({ start: spanStart, end: offset });
        }
        fenceChar = openMatch[1][0] as '`' | '~';
        fenceLen = openMatch[1].length;
      }
    } else {
      const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
        spanStart = offset + line.length + eol.length;
      }
    }

    offset += line.length + eol.length;
  }

  if (fenceChar === null && offset > spanStart) {
    proseSpans.push({ start: spanStart, end: offset });
  }

  // Scan prose spans cleanly in order, supporting `<details>` blocks spanning prose
  const tagEvents: Array<{ type: 'open' | 'close'; index: number; endIndex: number }> = [];
  const tagRe = /<\/?details\b[^>]*>/gi;

  for (const span of proseSpans) {
    const slice = source.slice(span.start, span.end);
    tagRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(slice)) !== null) {
      const isClose = m[0].startsWith('</');
      tagEvents.push({
        type: isClose ? 'close' : 'open',
        index: span.start + m.index,
        endIndex: span.start + m.index + m[0].length,
      });
    }
  }

  let depth = 0;
  let blockStart = -1;
  let bodyStart = -1;

  for (const ev of tagEvents) {
    if (ev.type === 'open') {
      if (depth === 0) {
        blockStart = ev.index;
        bodyStart = ev.endIndex;
      }
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
      if (depth === 0 && blockStart !== -1) {
        const rawInner = source.slice(bodyStart, ev.index);
        const summaryMatch = rawInner.match(/^\s*<summary\b[^>]*>([\s\S]*?)<\/summary>/i);
        const summary = summaryMatch
          ? stripInlineTags(summaryMatch[1]) || 'Details'
          : 'Details';
        const body = summaryMatch
          ? rawInner.slice(summaryMatch[0].length).trim()
          : rawInner.trim();

        blocks.push({
          start: blockStart,
          end: ev.endIndex,
          summary,
          body,
        });
        blockStart = -1;
        bodyStart = -1;
      }
    }
  }

  return blocks;
}

function createMarkdownCompiler(
  topics: readonly WikiTopic[],
  mermaidBlocks: string[],
  codeBlocks: string[]
): Marked {
  const renderer = new Renderer();

  // Security: NEVER pass through raw HTML; escape it cleanly so `<script>`, `<svg>`, `<tag>` render inertly.
  renderer.html = ({ text }: Tokens.HTML | Tokens.Tag) => escapeHtml(text);

  // Security: NEVER render <img> (prevents IP leaks to remote hosts and hostile img handlers).
  renderer.image = ({ href, title, text }: Tokens.Image) => {
    const label = escapeHtml((text || title || 'external image').trim() || 'external image');
    const safeUrl = isAllowedHttpUrl(href ?? '');
    if (safeUrl) {
      return `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" class="ca-md-ext-link ca-md-img-link">[Image: ${label}]</a>`;
    }
    return `<span class="ca-md-blocked-img">[Image: ${label}]</span>`;
  };

  renderer.link = function ({ href, title, tokens }: Tokens.Link) {
    const rawHref = (href ?? '').trim();
    const innerHtml = this.parser.parseInline(tokens);
    const plainText = extractPlainTextFromTokens(tokens as Tokens.Generic[]);

    const wikiPageIdx = resolveInternalWikiTarget(rawHref, plainText, topics);
    if (wikiPageIdx !== null) {
      return `<button type="button" class="ca-md-wiki-link" data-ca-wiki-page="${wikiPageIdx}">${innerHtml}</button>`;
    }

    if (/^#[A-Za-z0-9_-]+$/.test(rawHref)) {
      return `<button type="button" class="ca-md-anchor-link" data-ca-anchor="${escapeHtml(rawHref.slice(1))}">${innerHtml}</button>`;
    }

    const safeHttpUrl = isAllowedHttpUrl(rawHref);
    if (safeHttpUrl) {
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      return `<a href="${escapeHtml(safeHttpUrl)}" target="_blank" rel="noopener noreferrer" class="ca-md-ext-link"${titleAttr}>${innerHtml}</a>`;
    }

    // Blocked scheme (javascript:, data:, vbscript:, file:, etc.) or unresolved relative target
    return `<span class="ca-md-blocked-link">${innerHtml}</span>`;
  };

  renderer.heading = function ({ tokens, depth }: Tokens.Heading) {
    const innerHtml = this.parser.parseInline(tokens);
    const plain = extractPlainTextFromTokens(tokens as Tokens.Generic[]);
    const slug = slugifyHeading(plain);
    const attr = slug ? ` data-ca-heading="${escapeHtml(slug)}"` : '';
    const level = Math.min(6, Math.max(1, depth));
    return `<h${level}${attr}>${innerHtml}</h${level}>\n`;
  };

  renderer.code = ({ text, lang }: Tokens.Code) => {
    const language = (lang ?? '').trim().toLowerCase().split(/\s+/)[0] ?? '';
    if (language === 'mermaid') {
      const idx = mermaidBlocks.length;
      mermaidBlocks.push(text);
      return `<div class="ca-md-mermaid-slot" data-ca-mermaid-idx="${idx}"></div>\n`;
    }

    const idx = codeBlocks.length;
    codeBlocks.push(text);
    const langLabel = escapeHtml(language || 'text');
    return (
      `<div class="ca-md-codewrap">` +
      `<div class="ca-md-codebar">` +
      `<span class="ca-md-codelang">${langLabel}</span>` +
      `<button type="button" class="ca-md-copy-btn" data-ca-copy-idx="${idx}">Copy</button>` +
      `</div>` +
      `<pre class="ca-md-pre"><code>${escapeHtml(text)}</code></pre>` +
      `</div>\n`
    );
  };

  return new Marked({
    gfm: true,
    breaks: false,
    renderer,
  });
}

function isRelevantSourceFilesSummary(summary: string): boolean {
  return /relevant\s+source\s+files/i.test(summary);
}

function compileMarkdownRecursive(
  source: string,
  compiler: Marked,
  renderedDetailsMap: Map<string, string>,
  bottomDetails: string[],
  nonce: string,
  depth: number = 0
): string {
  // Bound recursion defensively in case of deeply nested `<details>`
  if (depth > 8) {
    return compiler.parse(source) as string;
  }

  const blocks = findTopLevelDetailsOutsideCode(source);
  if (blocks.length === 0) {
    return compiler.parse(source) as string;
  }

  let transformed = '';
  let cursor = 0;

  for (const block of blocks) {
    transformed += source.slice(cursor, block.start);
    const bodyHtml = compileMarkdownRecursive(
      block.body,
      compiler,
      renderedDetailsMap,
      bottomDetails,
      nonce,
      depth + 1
    );
    const detailsHtml =
      `<details class="ca-md-details">` +
      `<summary class="ca-md-summary">${escapeHtml(block.summary)}</summary>` +
      `<div class="ca-md-details-body">${bodyHtml}</div>` +
      `</details>`;

    if (depth === 0 && isRelevantSourceFilesSummary(block.summary)) {
      bottomDetails.push(detailsHtml);
      transformed += '\n\n';
    } else {
      const tokenKey = `CA_DETAILS_${nonce}_${renderedDetailsMap.size}_TOKEN`;
      renderedDetailsMap.set(tokenKey, detailsHtml);
      transformed += `\n\n${tokenKey}\n\n`;
    }
    cursor = block.end;
  }

  transformed += source.slice(cursor);

  let compiled = compiler.parse(transformed) as string;
  for (const [tokenKey, detailsHtml] of renderedDetailsMap.entries()) {
    // Strip `<p>` wrapper that CommonMark places around standalone placeholder paragraphs
    compiled = compiled
      .replace(`<p>${tokenKey}</p>`, detailsHtml)
      .replace(tokenKey, detailsHtml);
  }
  if (depth === 0 && bottomDetails.length > 0) {
    compiled += `\n${bottomDetails.join('\n')}`;
  }
  return compiled;
}

function sanitizeCompiledHtml(rawHtml: string): string {
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = node.getAttribute('href');
      if (!href || !isAllowedHttpUrl(href)) {
        node.removeAttribute('href');
        node.removeAttribute('target');
        node.removeAttribute('rel');
      } else {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }
    if (node.tagName === 'BUTTON' && !node.getAttribute('type')) {
      node.setAttribute('type', 'button');
    }
  });

  try {
    return DOMPurify.sanitize(rawHtml, {
      ALLOWED_TAGS,
      ALLOWED_ATTR,
      FORBID_TAGS,
      FORBID_ATTR,
      ALLOW_DATA_ATTR: false,
      ALLOWED_URI_REGEXP: /^https?:\/\//i,
    });
  } finally {
    DOMPurify.removeHook('afterSanitizeAttributes');
  }
}

/**
 * Renders untrusted DeepWiki Markdown for a single wiki page:
 * - Zero raw HTML pass-through (only balanced `<details><summary>` blocks converted safely)
 * - Strictly http/https links (`rel="noopener noreferrer"`), plus internal wiki navigation buttons
 * - Remote images blocked (rendered as alt-text placeholder/link without `<img>`)
 * - Mermaid blocks extracted to indexed placeholder slots
 * - Defense-in-depth sanitized via DOMPurify.
 */
export function renderSafeWikiMarkdown(
  markdown: string,
  topics: readonly WikiTopic[] = [],
  options?: RenderWikiMarkdownOptions
): RenderedMarkdownResult {
  const dedupedMarkdown = stripDuplicateLeadingHeading(markdown, options?.pageTitle);
  const mermaidBlocks: string[] = [];
  const codeBlocks: string[] = [];
  const compiler = createMarkdownCompiler(topics, mermaidBlocks, codeBlocks);
  const renderedDetailsMap = new Map<string, string>();
  const bottomDetails: string[] = [];
  const nonce = Math.random().toString(36).slice(2, 10);

  const rawHtml = compileMarkdownRecursive(
    dedupedMarkdown,
    compiler,
    renderedDetailsMap,
    bottomDetails,
    nonce
  );
  const cleanHtml = sanitizeCompiledHtml(rawHtml);

  return {
    html: cleanHtml,
    mermaidBlocks,
    codeBlocks,
  };
}

