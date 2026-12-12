import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

const OWNER = 'JanavRana';
const REPO = 'CodeAtlas';
const FULL_REPO = `${OWNER}/${REPO}`;
const DELAY_MS = 1500;

interface HttpLogEntry {
  method: string;
  url: string;
  status: number;
  latencyMs: number;
  headers: Record<string, string>;
}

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

function buildArgsFromSchema(tool: Tool, extra: { question?: string; query?: string }): Record<string, unknown> {
  const schema = tool.inputSchema as {
    properties?: Record<string, { type?: string; description?: string; minimum?: number }>;
    required?: string[];
  };
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const args: Record<string, unknown> = {};

  for (const [propName, propDef] of Object.entries(props)) {
    const desc = (propDef.description ?? '').toLowerCase();
    const keyLower = propName.toLowerCase();
    if (keyLower.includes('repo') || desc.includes('owner/repo') || desc.includes('github repository')) {
      args[propName] = FULL_REPO;
    } else if (keyLower.includes('question') || desc.includes('question')) {
      args[propName] = extra.question ?? `What are the main components, docs, and purpose of ${FULL_REPO}?`;
    } else if (keyLower.includes('query') || desc.includes('part of a repository')) {
      args[propName] = extra.query ?? FULL_REPO;
    } else if (propDef.type === 'integer' && required.has(propName)) {
      args[propName] = propDef.minimum ?? 5;
    } else if (keyLower === 'limit') {
      args[propName] = 5;
    }
  }
  return args;
}

async function callAndSave(
  client: Client,
  logs: HttpLogEntry[],
  serviceId: 'deepwiki' | 'gitdiagram',
  tool: Tool,
  args: Record<string, unknown>,
  readyAtIso: string
): Promise<{ isError: boolean; httpStatus: number | null; text: string }> {
  const outDir = join(process.cwd(), 'fixtures', serviceId);
  await mkdir(outDir, { recursive: true });

  const logStart = logs.length;
  const startedAt = Date.now();
  const startPerf = performance.now();
  let response: unknown = null;
  let errorText: string | null = null;
  let isError = false;

  try {
    const res = await client.callTool(
      { name: tool.name, arguments: args },
      undefined,
      { timeout: 120000, resetTimeoutOnProgress: true }
    );
    response = res;
    isError = Boolean((res as { isError?: boolean }).isError);
  } catch (err) {
    isError = true;
    errorText = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  }

  const latencyMs = Math.round(performance.now() - startPerf);
  const callLogs = logs.slice(logStart);
  const httpStatus = callLogs[callLogs.length - 1]?.status ?? null;
  const elapsedSinceReadyMs = startedAt - new Date(readyAtIso).getTime();

  const payload = {
    service: serviceId,
    tool: tool.name,
    repoLabel: 'post-generation',
    repository: FULL_REPO,
    userConfirmedReadyAt: readyAtIso,
    elapsedSinceReadyMs,
    capturedAt: new Date().toISOString(),
    arguments: args,
    latencyMs,
    httpStatus,
    httpLogs: callLogs,
    isError,
    errorText,
    response,
  };

  const fileName = `${tool.name}__${OWNER}__${REPO}__post-generation.json`;
  const outPath = join(outDir, fileName);
  await writeFile(outPath, JSON.stringify(payload, null, 2), 'utf8');

  const contentText =
    (response as { content?: Array<{ text?: string }> } | null)?.content?.[0]?.text ?? errorText ?? '';
  const bytes = Buffer.byteLength(response ? JSON.stringify(response) : contentText, 'utf8');
  console.log(
    `  [${serviceId}] ${tool.name}(${FULL_REPO}) -> HTTP ${httpStatus ?? 'n/a'}, ${latencyMs}ms, ${bytes}B, isError=${isError}, elapsedSinceReady=${Math.round(elapsedSinceReadyMs / 1000)}s`
  );

  return { isError, httpStatus, text: contentText };
}

async function runGitDiagram(readyAtIso: string): Promise<void> {
  const logs: HttpLogEntry[] = [];
  const client = new Client({ name: 'codeatlas-postgen', version: '0.0.1' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL('https://gitdiagram.com/mcp'), {
    fetch: createLoggingFetch(logs),
  });
  await client.connect(transport);
  const { tools } = await client.listTools();

  const getTool = tools.find((t) => {
    const d = (t.description ?? '').toLowerCase();
    return d.includes('mermaid') || (d.includes('architecture') && !d.includes('video'));
  });
  const findTool = tools.find((t) =>
    Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}).some((p) =>
      p.toLowerCase().includes('query')
    )
  );

  if (getTool) {
    const res = await callAndSave(client, logs, 'gitdiagram', getTool, buildArgsFromSchema(getTool, {}), readyAtIso);
    if (res.httpStatus === 429 || res.httpStatus === 403) {
      await client.close();
      return;
    }
    await sleep(DELAY_MS);
  }
  if (findTool) {
    await callAndSave(
      client,
      logs,
      'gitdiagram',
      findTool,
      buildArgsFromSchema(findTool, { query: FULL_REPO }),
      readyAtIso
    );
  }
  await client.close();
}

async function runDeepWiki(readyAtIso: string, mode: 'full' | 'structure-only'): Promise<boolean> {
  const logs: HttpLogEntry[] = [];
  const client = new Client({ name: 'codeatlas-postgen', version: '0.0.1' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL('https://mcp.deepwiki.com/mcp'), {
    fetch: createLoggingFetch(logs),
  });
  await client.connect(transport);
  const { tools } = await client.listTools();

  const structureTool = tools.find((t) => (t.description ?? '').toLowerCase().includes('topics'));
  const contentsTool = tools.find((t) => {
    const d = (t.description ?? '').toLowerCase();
    const props = Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {});
    return d.includes('documentation') && props.length === 1 && t.name !== structureTool?.name;
  });
  const qaTool = tools.find((t) =>
    Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}).some((p) =>
      p.toLowerCase().includes('question')
    )
  );

  let indexed = false;
  if (structureTool) {
    const res = await callAndSave(
      client,
      logs,
      'deepwiki',
      structureTool,
      buildArgsFromSchema(structureTool, {}),
      readyAtIso
    );
    indexed = !res.isError && res.httpStatus === 200;
    if (mode === 'structure-only' || !indexed || res.httpStatus === 429 || res.httpStatus === 403) {
      await client.close();
      return indexed;
    }
    await sleep(DELAY_MS);
  }

  if (contentsTool && indexed) {
    const res = await callAndSave(
      client,
      logs,
      'deepwiki',
      contentsTool,
      buildArgsFromSchema(contentsTool, {}),
      readyAtIso
    );
    if (res.httpStatus === 429 || res.httpStatus === 403) {
      await client.close();
      return indexed;
    }
    await sleep(DELAY_MS);
  }

  if (qaTool && indexed) {
    await callAndSave(
      client,
      logs,
      'deepwiki',
      qaTool,
      buildArgsFromSchema(qaTool, {
        question: `What are the main components, design decisions, and planned phases of ${FULL_REPO}?`,
      }),
      readyAtIso
    );
  }

  await client.close();
  return indexed;
}

async function main(): Promise<void> {
  const readyAtIso = process.env.READY_AT_ISO ?? new Date().toISOString();
  const mode = process.argv.includes('--structure-only') ? 'structure-only' : 'full';
  console.log(`=== Step 2b post-generation check (mode=${mode}, readyAt=${readyAtIso}) ===`);

  if (mode === 'structure-only') {
    await runDeepWiki(readyAtIso, 'structure-only');
    return;
  }

  await runGitDiagram(readyAtIso);
  await sleep(2000);
  const indexed = await runDeepWiki(readyAtIso, 'full');
  if (!indexed) {
    console.log('DeepWiki still reports not indexed. Wait 10 minutes and run with --structure-only once.');
    process.exitCode = 2;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

