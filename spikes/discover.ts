import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

interface HttpLogEntry {
  method: string;
  url: string;
  status: number;
  latencyMs: number;
  headers: Record<string, string>;
}

interface ServiceTarget {
  id: 'deepwiki' | 'gitdiagram';
  url: string;
}

const SERVICES: ServiceTarget[] = [
  { id: 'deepwiki', url: 'https://mcp.deepwiki.com/mcp' },
  { id: 'gitdiagram', url: 'https://gitdiagram.com/mcp' },
];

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

async function discoverViaRawJsonRpc(url: string, logs: HttpLogEntry[]): Promise<unknown> {
  const loggedFetch = createLoggingFetch(logs);
  const commonHeaders = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };

  const initRes = await loggedFetch(url, {
    method: 'POST',
    headers: commonHeaders,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'codeatlas-spike-raw', version: '0.0.1' },
      },
    }),
  });
  const initText = await initRes.text();
  const sessionId = initRes.headers.get('mcp-session-id');

  const sessionHeaders: Record<string, string> = { ...commonHeaders };
  if (sessionId) sessionHeaders['mcp-session-id'] = sessionId;

  await loggedFetch(url, {
    method: 'POST',
    headers: sessionHeaders,
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    }),
  });

  const listRes = await loggedFetch(url, {
    method: 'POST',
    headers: sessionHeaders,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    }),
  });
  const listText = await listRes.text();
  return { initText, listText };
}

async function discoverService(service: ServiceTarget): Promise<void> {
  const logs: HttpLogEntry[] = [];
  const loggedFetch = createLoggingFetch(logs);
  const outDir = join(process.cwd(), 'fixtures', service.id);
  await mkdir(outDir, { recursive: true });

  console.log(`\n=== Discovering ${service.id} (${service.url}) ===`);
  const client = new Client(
    { name: 'codeatlas-spike', version: '0.0.1' },
    { capabilities: {} }
  );
  const transport = new StreamableHTTPClientTransport(new URL(service.url), {
    fetch: loggedFetch,
  });

  let payload: Record<string, unknown>;
  try {
    const start = performance.now();
    await client.connect(transport);
    const connectMs = Math.round(performance.now() - start);

    const listStart = performance.now();
    const toolsResult = await client.listTools();
    const listToolsMs = Math.round(performance.now() - listStart);

    payload = {
      service: service.id,
      url: service.url,
      capturedAt: new Date().toISOString(),
      clientMethod: 'official-sdk',
      sdkConnectMs: connectMs,
      listToolsMs,
      sessionId: transport.sessionId ?? null,
      serverVersion: client.getServerVersion() ?? null,
      serverCapabilities: client.getServerCapabilities() ?? null,
      toolsList: toolsResult,
      httpLogs: logs,
    };

    console.log(
      `Connected via SDK in ${connectMs}ms; tools/list in ${listToolsMs}ms; found ${toolsResult.tools.length} tool(s):`
    );
    for (const tool of toolsResult.tools) {
      console.log(`  - ${tool.name}`);
    }
    await client.close();
  } catch (err) {
    const errorMessage = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    console.error(`SDK failed for ${service.id}: ${errorMessage}`);
    console.log(`Falling back to raw JSON-RPC for ${service.id}...`);
    const rawFallback = await discoverViaRawJsonRpc(service.url, logs);
    payload = {
      service: service.id,
      url: service.url,
      capturedAt: new Date().toISOString(),
      clientMethod: 'raw-jsonrpc-fallback',
      sdkError: errorMessage,
      rawFallback,
      httpLogs: logs,
    };
  }

  const outPath = join(outDir, 'tools_list.json');
  await writeFile(outPath, JSON.stringify(payload, null, 2), 'utf8');
  console.log(`Saved ${outPath}`);
}

async function main(): Promise<void> {
  for (const service of SERVICES) {
    await discoverService(service);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

