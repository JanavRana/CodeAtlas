import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';

interface HttpLogEntry {
  method: string;
  url: string;
  status: number;
  latencyMs: number;
  headers: Record<string, string>;
}

const CALLS_PER_SERVER = 4;
const DELAY_MS = 350;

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

async function checkCorsPreflight(url: string): Promise<Record<string, unknown>> {
  const origin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const start = performance.now();
  const res = await fetch(url, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type, accept, mcp-session-id',
    },
  });
  const latencyMs = Math.round(performance.now() - start);
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => {
    headers[k] = v;
  });
  return { url, origin, status: res.status, latencyMs, headers };
}

function buildLightweightArgs(tool: Tool): Record<string, unknown> {
  const schema = tool.inputSchema as {
    properties?: Record<string, { type?: string; description?: string }>;
  };
  const props = schema.properties ?? {};
  const args: Record<string, unknown> = {};
  for (const [k, def] of Object.entries(props)) {
    const kl = k.toLowerCase();
    const dl = (def.description ?? '').toLowerCase();
    if (kl.includes('repo') || dl.includes('owner/repo')) {
      args[k] = 'facebook/react';
    } else if (kl.includes('query') || dl.includes('part of a repository')) {
      args[k] = 'react';
    } else if (kl === 'limit') {
      args[k] = 3;
    }
  }
  return args;
}

async function runRateLimitSeries(
  serviceId: 'deepwiki' | 'gitdiagram',
  url: string,
  pickTool: (tools: Tool[]) => Tool | undefined
): Promise<Record<string, unknown>> {
  const logs: HttpLogEntry[] = [];
  const client = new Client({ name: 'codeatlas-ratelimit', version: '0.0.1' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    fetch: createLoggingFetch(logs),
  });
  await client.connect(transport);
  const { tools } = await client.listTools();
  const tool = pickTool(tools);
  if (!tool) throw new Error(`No suitable lightweight tool found on ${serviceId}`);

  const args = buildLightweightArgs(tool);
  const calls: Array<Record<string, unknown>> = [];
  let stoppedEarly = false;

  for (let i = 1; i <= CALLS_PER_SERVER; i++) {
    const startIdx = logs.length;
    const t0 = performance.now();
    let isError = false;
    let errorText: string | null = null;
    try {
      const res = await client.callTool({ name: tool.name, arguments: args });
      isError = Boolean((res as { isError?: boolean }).isError);
    } catch (err) {
      isError = true;
      errorText = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
    const latencyMs = Math.round(performance.now() - t0);
    const callLogs = logs.slice(startIdx);
    const status = callLogs[callLogs.length - 1]?.status ?? null;
    const headers = callLogs[callLogs.length - 1]?.headers ?? {};
    const rateHeaders = Object.fromEntries(
      Object.entries(headers).filter(([k]) => /rate|retry|limit|cf-|server-timing|vary|access-control/i.test(k))
    );

    calls.push({ seq: i, status, latencyMs, isError, errorText, rateHeaders, allHeaders: headers });
    console.log(`  [${serviceId}] #${i} ${tool.name} -> HTTP ${status ?? 'n/a'} (${latencyMs}ms)`);

    if (status === 429 || status === 403) {
      stoppedEarly = true;
      console.warn(`  Stopping ${serviceId} immediately on HTTP ${status}`);
      break;
    }
    if (i < CALLS_PER_SERVER) await sleep(DELAY_MS);
  }

  await client.close();
  return { service: serviceId, url, tool: tool.name, arguments: args, stoppedEarly, calls };
}

async function main(): Promise<void> {
  const outDir = join(process.cwd(), 'fixtures');
  await mkdir(outDir, { recursive: true });

  console.log('=== Step 4: CORS OPTIONS preflight + gentle 4-call rate-limit check ===');
  const corsDeepWiki = await checkCorsPreflight('https://mcp.deepwiki.com/mcp');
  const corsGitDiagram = await checkCorsPreflight('https://gitdiagram.com/mcp');
  console.log(`  CORS preflight deepwiki: HTTP ${corsDeepWiki.status}`);
  console.log(`  CORS preflight gitdiagram: HTTP ${corsGitDiagram.status}`);

  const deepwiki = await runRateLimitSeries('deepwiki', 'https://mcp.deepwiki.com/mcp', (tools) =>
    tools.find((t) => (t.description ?? '').toLowerCase().includes('topics'))
  );
  await sleep(1500);
  const gitdiagram = await runRateLimitSeries('gitdiagram', 'https://gitdiagram.com/mcp', (tools) =>
    tools.find((t) =>
      Object.keys((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}).some((p) =>
        p.toLowerCase().includes('query')
      )
    )
  );

  const report = {
    capturedAt: new Date().toISOString(),
    callsPerServer: CALLS_PER_SERVER,
    delayMs: DELAY_MS,
    corsPreflight: { deepwiki: corsDeepWiki, gitdiagram: corsGitDiagram },
    rateLimitSeries: { deepwiki, gitdiagram },
  };
  const outPath = join(outDir, 'ratelimit_check.json');
  await writeFile(outPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(`Saved ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

