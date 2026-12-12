import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

interface RepoTarget {
  label: string;
  owner: string;
  repo: string;
}

const TEST_REPOS: RepoTarget[] = [
  { label: 'never-indexed', owner: 'JanavRana', repo: 'CodeAtlas' },
  { label: 'small', owner: 'sindresorhus', repo: 'is-odd' },
  { label: 'obscure', owner: 'Deadlock-too', repo: 'howlongtobeat-ts' },
  { label: 'popular', owner: 'facebook', repo: 'react' },
  { label: 'very-large', owner: 'torvalds', repo: 'linux' },
];

interface HttpLogEntry {
  method: string;
  url: string;
  status: number;
  latencyMs: number;
  headers: Record<string, string>;
}

interface ProbeSummaryRow {
  service: 'deepwiki' | 'gitdiagram';
  tool: string;
  repoLabel: string;
  repoFull: string;
  httpStatus: number | null;
  latencyMs: number;
  responseBytes: number;
  isError: boolean;
  errorText: string | null;
  fixturePath: string;
}

const DELAY_MS = 1500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createLoggingFetch(logs: HttpLogEntry[]): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const start = performance.now();
    const res = await fetch(input, init);
    const latencyMs = Math.round(performance.now() - start);
    const headers: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      headers[key] = value;
    });
    logs.push({
      method: init?.method ?? 'GET',
      url: typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      status: res.status,
      latencyMs,
      headers,
    });
    return res;
  };
}

function buildArgsFromSchema(
  tool: Tool,
  target: RepoTarget,
  extra: { question?: string; query?: string }
): Record<string, unknown> {
  const fullRepo = `${target.owner}/${target.repo}`;
  const schema = tool.inputSchema as {
    properties?: Record<string, { type?: string; description?: string; minimum?: number; maximum?: number }>;
    required?: string[];
  };
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const args: Record<string, unknown> = {};

  for (const [propName, propDef] of Object.entries(props)) {
    const desc = (propDef.description ?? '').toLowerCase();
    const keyLower = propName.toLowerCase();

    if (
      keyLower.includes('repo') ||
      desc.includes('owner/repo') ||
      desc.includes('github repository')
    ) {
      args[propName] = fullRepo;
    } else if (keyLower.includes('question') || desc.includes('question')) {
      args[propName] = extra.question ?? `What are the main components and architecture of ${fullRepo}?`;
    } else if (keyLower.includes('query') || desc.includes('part of a repository')) {
      args[propName] = extra.query ?? fullRepo;
    } else if (propDef.type === 'integer' && required.has(propName)) {
      args[propName] = propDef.minimum ?? 5;
    } else if (keyLower === 'limit') {
      args[propName] = 5;
    }
  }

  return args;
}

function selectDeepWikiTools(tools: Tool[]): Tool[] {
  const structure = tools.find((t) => {
    const d = (t.description ?? '').toLowerCase();
    return d.includes('topics') || d.includes('structure') || t.name.includes('structure');
  });
  const contents = tools.find((t) => {
    const d = (t.description ?? '').toLowerCase();
    const props = Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
    return (d.includes('documentation') || d.includes('view')) && props.length === 1 && t.name !== structure?.name;
  });
  const qa = tools.find((t) => {
    const props = Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
    return props.some((p) => p.toLowerCase().includes('question'));
  });

  return [structure, contents, qa].filter((t): t is Tool => Boolean(t));
}

function selectGitDiagramTools(tools: Tool[]): Tool[] {
  const getDiagram = tools.find((t) => {
    const d = (t.description ?? '').toLowerCase();
    return d.includes('mermaid') || (d.includes('architecture') && !d.includes('video'));
  });
  const findDiagrams = tools.find((t) => {
    const props = Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
    return props.some((p) => p.toLowerCase().includes('query'));
  });

  return [getDiagram, findDiagrams].filter((t): t is Tool => Boolean(t));
}

async function probeService(
  serviceId: 'deepwiki' | 'gitdiagram',
  url: string,
  selectTools: (tools: Tool[]) => Tool[],
  summary: ProbeSummaryRow[]
): Promise<void> {
  console.log(`\n=== Probing ${serviceId} (${url}) ===`);
  const logs: HttpLogEntry[] = [];
  const loggedFetch = createLoggingFetch(logs);
  const outDir = join(process.cwd(), 'fixtures', serviceId);
  await mkdir(outDir, { recursive: true });

  const client = new Client(
    { name: 'codeatlas-probe', version: '0.0.1' },
    { capabilities: {} }
  );
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    fetch: loggedFetch,
  });

  await client.connect(transport);
  const { tools } = await client.listTools();
  const chosenTools = selectTools(tools);
  console.log(`Discovered ${tools.length} tools; selected order: ${chosenTools.map((t) => t.name).join(', ')}`);

  let blocked = false;
  for (const target of TEST_REPOS) {
    if (blocked) break;
    const fullRepo = `${target.owner}/${target.repo}`;
    for (const tool of chosenTools) {
      if (blocked) break;

      const args = buildArgsFromSchema(tool, target, {
        question: `What are the main components, entry points, and purpose of ${fullRepo}?`,
        query: fullRepo,
      });

      const logStartIdx = logs.length;
      const start = performance.now();
      let result: unknown = null;
      let errorText: string | null = null;
      let isError = false;

      try {
        const res = await client.callTool(
          { name: tool.name, arguments: args },
          undefined,
          { timeout: 120000, resetTimeoutOnProgress: true }
        );
        result = res;
        isError = Boolean((res as { isError?: boolean }).isError);
      } catch (err) {
        isError = true;
        errorText = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      }

      const latencyMs = Math.round(performance.now() - start);
      const callHttpLogs = logs.slice(logStartIdx);
      const lastHttp = callHttpLogs[callHttpLogs.length - 1] ?? null;
      const httpStatus = lastHttp?.status ?? null;

      const fixtureObj = {
        service: serviceId,
        tool: tool.name,
        repoLabel: target.label,
        repository: fullRepo,
        capturedAt: new Date().toISOString(),
        arguments: args,
        latencyMs,
        httpStatus,
        httpLogs: callHttpLogs,
        isError,
        errorText,
        response: result,
      };

      const serialized = JSON.stringify(fixtureObj, null, 2);
      const responseBytes = Buffer.byteLength(
        result ? JSON.stringify(result) : errorText ?? '',
        'utf8'
      );

      const safeFile = `${tool.name}__${target.owner}__${target.repo}.json`;
      const fixturePath = join(outDir, safeFile);
      await writeFile(fixturePath, serialized, 'utf8');

      console.log(
        `  [${target.label}] ${tool.name}(${fullRepo}) -> HTTP ${httpStatus ?? 'n/a'}, ${latencyMs}ms, ${responseBytes}B, isError=${isError}${errorText ? ` (${errorText})` : ''}`
      );

      summary.push({
        service: serviceId,
        tool: tool.name,
        repoLabel: target.label,
        repoFull: fullRepo,
        httpStatus,
        latencyMs,
        responseBytes,
        isError,
        errorText,
        fixturePath: `spikes/fixtures/${serviceId}/${safeFile}`,
      });

      if (httpStatus === 429 || httpStatus === 403) {
        console.warn(`Received HTTP ${httpStatus}; stopping calls to ${serviceId} immediately.`);
        blocked = true;
        break;
      }

      await sleep(DELAY_MS);
    }
  }

  await client.close();
}

async function main(): Promise<void> {
  const summary: ProbeSummaryRow[] = [];
  await probeService('deepwiki', 'https://mcp.deepwiki.com/mcp', selectDeepWikiTools, summary);
  await sleep(2000);
  await probeService('gitdiagram', 'https://gitdiagram.com/mcp', selectGitDiagramTools, summary);

  const summaryPath = join(process.cwd(), 'fixtures', 'probe_summary.json');
  await writeFile(summaryPath, JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\nSaved summary to ${summaryPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

