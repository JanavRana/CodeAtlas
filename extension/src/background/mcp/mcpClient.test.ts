import { describe, expect, it, vi } from 'vitest';
import { McpClient } from './mcpClient';
import { McpClientError, type McpTool } from './mcpParser';

function jsonResponse(body: unknown, init?: { status?: number; headers?: Record<string, string> }) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
}

function sseResponse(events: unknown[], init?: { status?: number; headers?: Record<string, string> }) {
  const payload = events.map((ev) => `event: message\ndata: ${JSON.stringify(ev)}\n\n`).join('');
  return new Response(payload, {
    status: init?.status ?? 200,
    headers: {
      'Content-Type': 'text/event-stream',
      ...(init?.headers ?? {}),
    },
  });
}

const SAMPLE_TOOLS: McpTool[] = [
  {
    name: 'read_wiki_structure',
    inputSchema: {
      type: 'object',
      properties: { repoName: { type: 'string' } },
      required: ['repoName'],
    },
  },
  {
    name: 'ask_question', // renamed alias!
    inputSchema: {
      type: 'object',
      properties: {
        repoName: { type: 'string' },
        question: { type: 'string' },
      },
      required: ['repoName', 'question'],
    },
  },
];

describe('McpClient', () => {
  it('completes initialize -> initialized -> tools/list -> tools/call via SSE and caches tools/list', async () => {
    const seenMethods: string[] = [];
    const seenSessionHeaders: Array<string | null> = [];
    const seenAcceptHeaders: Array<string | null> = [];

    const fetchMock: typeof fetch = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id?: number; method: string };
      seenMethods.push(body.method);
      const headers = new Headers(init?.headers);
      seenSessionHeaders.push(headers.get('mcp-session-id'));
      seenAcceptHeaders.push(headers.get('Accept'));

      if (body.method === 'initialize') {
        return sseResponse(
          [{ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26' } }],
          { headers: { 'mcp-session-id': 'sess-123' } }
        );
      }
      if (body.method === 'notifications/initialized') {
        return new Response(null, { status: 202 });
      }
      if (body.method === 'tools/list') {
        return sseResponse([{ jsonrpc: '2.0', id: body.id, result: { tools: SAMPLE_TOOLS } }]);
      }
      return sseResponse([
        { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'ok' }] } },
      ]);
    });

    const client = new McpClient({ endpoint: 'https://example.test/mcp', fetchImpl: fetchMock });

    const r1 = await client.callTool({
      aliases: ['read_wiki_structure'],
      repoValue: 'facebook/react',
      timeoutMs: 5000,
    });
    const r2 = await client.callTool({
      aliases: ['ask_wiki_question', 'ask_question'],
      repoValue: 'facebook/react',
      extraArgs: { question: 'What is fiber?' },
      timeoutMs: 5000,
    });

    expect(r1.content?.[0]?.text).toBe('ok');
    expect(r2.content?.[0]?.text).toBe('ok');
    // Handshake runs only once; tools/list is cached for worker lifetime
    expect(seenMethods).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/call',
      'tools/call',
    ]);
    expect(seenSessionHeaders).toEqual([null, 'sess-123', 'sess-123', 'sess-123', 'sess-123']);
    expect(seenAcceptHeaders.every((h) => h === 'application/json, text/event-stream')).toBe(true);
  });

  it('supports plain application/json responses and detects isError', async () => {
    const fetchMock: typeof fetch = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { id?: number; method: string };
      if (body.method === 'initialize') return jsonResponse({ jsonrpc: '2.0', id: body.id, result: {} });
      if (body.method === 'notifications/initialized') return new Response('', { status: 202 });
      if (body.method === 'tools/list') {
        return jsonResponse({ jsonrpc: '2.0', id: body.id, result: { tools: SAMPLE_TOOLS } });
      }
      return jsonResponse({
        jsonrpc: '2.0',
        id: body.id,
        result: { isError: true, content: [{ type: 'text', text: 'Repository not found' }] },
      });
    });

    const client = new McpClient({ endpoint: 'https://example.test/mcp', fetchImpl: fetchMock });
    const res = await client.callTool({
      aliases: ['read_wiki_structure'],
      repoValue: 'missing/repo',
      timeoutMs: 5000,
    });
    expect(res.isError).toBe(true);
    expect(res.content?.[0]?.text).toBe('Repository not found');
  });

  it('maps HTTP 429 with and without Retry-After to RateLimited', async () => {
    const make429 = (retryAfter?: string): typeof fetch =>
      vi.fn(async () =>
        new Response('Too Many Requests', {
          status: 429,
          headers: retryAfter ? { 'Retry-After': retryAfter } : {},
        })
      );

    const c1 = new McpClient({ endpoint: 'https://example.test/mcp', fetchImpl: make429('15') });
    await expect(
      c1.callTool({ aliases: ['read_wiki_structure'], repoValue: 'a/b', timeoutMs: 5000 })
    ).rejects.toMatchObject({ code: 'RateLimited', retryAfterMs: 15000, statusCode: 429 });

    const c2 = new McpClient({ endpoint: 'https://example.test/mcp', fetchImpl: make429() });
    await expect(
      c2.callTool({ aliases: ['read_wiki_structure'], repoValue: 'a/b', timeoutMs: 5000 })
    ).rejects.toMatchObject({ code: 'RateLimited', retryAfterMs: undefined, statusCode: 429 });
  });

  it('maps aborted requests to Timeout', async () => {
    const fetchMock: typeof fetch = vi.fn(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted.');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );

    const client = new McpClient({
      endpoint: 'https://example.test/mcp',
      fetchImpl: fetchMock,
      handshakeTimeoutMs: 25,
    });
    await expect(
      client.callTool({ aliases: ['read_wiki_structure'], repoValue: 'a/b', timeoutMs: 25 })
    ).rejects.toMatchObject({ code: 'Timeout' });
  });

  it('rejects malformed SSE, empty body, JSON-RPC errors, and missing tool/arg schemas', async () => {
    // Malformed SSE
    const malformedSseFetch: typeof fetch = vi.fn(async () =>
      new Response('data: {bad-json\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    );
    const cMalformed = new McpClient({ endpoint: 'https://x/mcp', fetchImpl: malformedSseFetch });
    await expect(cMalformed.ensureTools()).rejects.toMatchObject({ code: 'SchemaMismatch' });

    // Empty body on RPC call
    const emptyFetch: typeof fetch = vi.fn(
      async () => new Response('', { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    const cEmpty = new McpClient({ endpoint: 'https://x/mcp', fetchImpl: emptyFetch });
    await expect(cEmpty.ensureTools()).rejects.toMatchObject({ code: 'SchemaMismatch' });

    // JSON-RPC error
    const rpcErrFetch: typeof fetch = vi.fn(async () =>
      jsonResponse({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'Server boom' } })
    );
    const cRpcErr = new McpClient({ endpoint: 'https://x/mcp', fetchImpl: rpcErrFetch });
    await expect(cRpcErr.ensureTools()).rejects.toMatchObject({ code: 'Unavailable' });

    // Missing tool & missing argument -> SchemaMismatch
    const badSchemaTools: McpTool[] = [
      {
        name: 'weird_tool',
        inputSchema: { type: 'object', properties: { unrelated: { type: 'string' } } },
      },
    ];
    const schemaFetch: typeof fetch = vi.fn(async (_u, init) => {
      const b = JSON.parse(String(init?.body)) as { id?: number; method: string };
      if (b.method === 'initialize') return jsonResponse({ jsonrpc: '2.0', id: b.id, result: {} });
      if (b.method === 'notifications/initialized') return new Response('', { status: 202 });
      return jsonResponse({ jsonrpc: '2.0', id: b.id, result: { tools: badSchemaTools } });
    });
    const cSchema = new McpClient({ endpoint: 'https://x/mcp', fetchImpl: schemaFetch });
    await expect(
      cSchema.callTool({ aliases: ['read_wiki_structure'], repoValue: 'a/b', timeoutMs: 1000 })
    ).rejects.toBeInstanceOf(McpClientError);
    await expect(
      cSchema.callTool({ aliases: ['weird_tool'], repoValue: 'a/b', timeoutMs: 1000 })
    ).rejects.toMatchObject({ code: 'SchemaMismatch' });
  });
});
