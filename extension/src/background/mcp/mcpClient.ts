import {
  McpClientError,
  parseMcpHttpResponse,
  parseRetryAfterMs,
  resolveToolAndArgs,
  type McpTool,
  type McpToolCallResult,
} from './mcpParser';

export interface McpClientOptions {
  endpoint: string;
  clientName?: string;
  clientVersion?: string;
  fetchImpl?: typeof fetch;
  handshakeTimeoutMs?: number;
}

export interface CallToolParams {
  aliases: string[];
  repoValue: string;
  extraArgs?: { question?: string };
  timeoutMs: number;
}

export class McpClient {
  private readonly endpoint: string;
  private readonly clientName: string;
  private readonly clientVersion: string;
  private readonly fetchImpl: typeof fetch;
  private readonly handshakeTimeoutMs: number;

  private sessionId: string | null = null;
  private toolsCache: McpTool[] | null = null;
  private handshakePromise: Promise<McpTool[]> | null = null;
  private nextId = 1;

  constructor(options: McpClientOptions) {
    this.endpoint = options.endpoint;
    this.clientName = options.clientName ?? 'codeatlas';
    this.clientVersion = options.clientVersion ?? '0.1.0';
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 20_000;
  }

  private async postRpc(
    body: Record<string, unknown>,
    expectResult: boolean,
    timeoutMs: number
  ): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (this.sessionId) {
      headers['mcp-session-id'] = this.sessionId;
    }

    let res: Response;
    try {
      res = await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new McpClientError('Timeout', `MCP request timed out after ${timeoutMs}ms`);
      }
      throw new McpClientError(
        'Unavailable',
        `Network error calling MCP server: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      clearTimeout(timer);
    }

    const nextSession = res.headers.get('mcp-session-id');
    if (nextSession) {
      this.sessionId = nextSession;
    }

    if (res.status === 429) {
      const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
      throw new McpClientError('RateLimited', 'MCP server rate limited request (HTTP 429)', {
        retryAfterMs,
        statusCode: 429,
      });
    }

    if (!res.ok) {
      throw new McpClientError('Unavailable', `MCP server returned HTTP ${res.status}`, {
        statusCode: res.status,
      });
    }

    const rawText = await res.text();
    const contentType = res.headers.get('content-type') ?? '';
    const rpc = parseMcpHttpResponse(rawText, contentType, expectResult);
    return rpc?.result ?? null;
  }

  async ensureTools(): Promise<McpTool[]> {
    if (this.toolsCache) return this.toolsCache;
    if (this.handshakePromise) return this.handshakePromise;

    this.handshakePromise = (async () => {
      try {
        await this.postRpc(
          {
            jsonrpc: '2.0',
            id: this.nextId++,
            method: 'initialize',
            params: {
              protocolVersion: '2025-03-26',
              capabilities: {},
              clientInfo: { name: this.clientName, version: this.clientVersion },
            },
          },
          true,
          this.handshakeTimeoutMs
        );

        await this.postRpc(
          {
            jsonrpc: '2.0',
            method: 'notifications/initialized',
          },
          false,
          this.handshakeTimeoutMs
        );

        const listResult = (await this.postRpc(
          {
            jsonrpc: '2.0',
            id: this.nextId++,
            method: 'tools/list',
            params: {},
          },
          true,
          this.handshakeTimeoutMs
        )) as { tools?: McpTool[] } | null;

        if (!listResult || !Array.isArray(listResult.tools)) {
          throw new McpClientError('SchemaMismatch', 'tools/list response missing tools array');
        }

        this.toolsCache = listResult.tools;
        return this.toolsCache;
      } finally {
        this.handshakePromise = null;
      }
    })();

    return this.handshakePromise;
  }

  async callTool(params: CallToolParams): Promise<McpToolCallResult> {
    const tools = await this.ensureTools();
    const resolved = resolveToolAndArgs(
      tools,
      params.aliases,
      params.repoValue,
      params.extraArgs
    );

    const result = await this.postRpc(
      {
        jsonrpc: '2.0',
        id: this.nextId++,
        method: 'tools/call',
        params: {
          name: resolved.toolName,
          arguments: resolved.arguments,
        },
      },
      true,
      params.timeoutMs
    );

    if (!result || typeof result !== 'object') {
      throw new McpClientError('SchemaMismatch', 'tools/call returned invalid result object');
    }

    return result as McpToolCallResult;
  }

  resetSessionForTests(): void {
    this.sessionId = null;
    this.toolsCache = null;
    this.handshakePromise = null;
  }
}

