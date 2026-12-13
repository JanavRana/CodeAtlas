import type { ErrorCode, ProviderError } from '../../shared/types';

export interface McpSchemaProperty {
  type?: string;
  description?: string;
  minimum?: number;
  maximum?: number;
}

export interface McpToolInputSchema {
  type?: string;
  properties?: Record<string, McpSchemaProperty>;
  required?: string[];
}

export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: McpToolInputSchema;
}

export interface JsonRpcErrorObject {
  code?: number;
  message?: string;
  data?: unknown;
}

export interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string | null;
  result?: unknown;
  error?: JsonRpcErrorObject;
}

export interface McpToolCallResult {
  content?: Array<{ type?: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
}

export class McpClientError extends Error {
  readonly code: ErrorCode;
  readonly retryAfterMs?: number;
  readonly statusCode?: number;

  constructor(
    code: ErrorCode,
    message: string,
    opts?: { retryAfterMs?: number; statusCode?: number }
  ) {
    super(message);
    this.name = 'McpClientError';
    this.code = code;
    this.retryAfterMs = opts?.retryAfterMs;
    this.statusCode = opts?.statusCode;
  }

  toProviderError(): ProviderError {
    return {
      code: this.code,
      message: this.message,
      ...(this.retryAfterMs !== undefined ? { retryAfterMs: this.retryAfterMs } : {}),
      ...(this.statusCode !== undefined ? { statusCode: this.statusCode } : {}),
    };
  }
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now()
): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    return Number.parseInt(trimmed, 10) * 1000;
  }

  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }

  return undefined;
}

export function parseSseJsonMessages(rawText: string): unknown[] {
  const messages: unknown[] = [];
  const blocks = rawText.split(/\r?\n\r?\n/);

  for (const block of blocks) {
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;

    const payload = dataLines.join('\n').trim();
    if (!payload || payload === '[DONE]') continue;

    try {
      messages.push(JSON.parse(payload));
    } catch (err) {
      throw new McpClientError(
        'SchemaMismatch',
        `Malformed JSON in SSE stream: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  return messages;
}

export function parseMcpHttpResponse(
  rawText: string,
  contentType: string,
  expectResult: boolean
): JsonRpcMessage | null {
  const trimmed = rawText.trim();
  if (!trimmed) {
    if (!expectResult) return null;
    throw new McpClientError('SchemaMismatch', 'Empty response body from MCP server');
  }

  let candidate: JsonRpcMessage | undefined;
  const isSse = contentType.toLowerCase().includes('text/event-stream');

  if (isSse) {
    const frames = parseSseJsonMessages(rawText);
    candidate = frames.find(
      (msg): msg is JsonRpcMessage =>
        Boolean(msg) &&
        typeof msg === 'object' &&
        ('result' in (msg as Record<string, unknown>) ||
          'error' in (msg as Record<string, unknown>))
    );
    if (!candidate) {
      if (!expectResult) return null;
      throw new McpClientError('SchemaMismatch', 'SSE stream contained no JSON-RPC result or error');
    }
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      throw new McpClientError(
        'SchemaMismatch',
        `Malformed JSON response from MCP server: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    if (Array.isArray(parsed)) {
      candidate = parsed.find(
        (msg): msg is JsonRpcMessage =>
          Boolean(msg) &&
          typeof msg === 'object' &&
          ('result' in (msg as Record<string, unknown>) ||
            'error' in (msg as Record<string, unknown>))
      );
    } else if (parsed && typeof parsed === 'object') {
      candidate = parsed as JsonRpcMessage;
    }

    if (!candidate) {
      if (!expectResult) return null;
      throw new McpClientError('SchemaMismatch', 'JSON response missing result or error object');
    }
  }

  if (candidate.error) {
    const rpcCode = candidate.error.code;
    const msg = candidate.error.message || 'MCP JSON-RPC error';
    const mappedCode: ErrorCode =
      rpcCode === -32601 || rpcCode === -32602 ? 'SchemaMismatch' : 'Unavailable';
    throw new McpClientError(mappedCode, `JSON-RPC error (${rpcCode ?? 'unknown'}): ${msg}`);
  }

  return candidate;
}

export function resolveToolAndArgs(
  tools: McpTool[],
  aliases: string[],
  repoValue: string,
  extraArgs?: { question?: string }
): { toolName: string; arguments: Record<string, unknown> } {
  let matchedTool: McpTool | undefined;
  for (const alias of aliases) {
    matchedTool = tools.find((t) => t.name === alias);
    if (matchedTool) break;
  }

  if (!matchedTool) {
    throw new McpClientError(
      'SchemaMismatch',
      `None of expected tools [${aliases.join(', ')}] found in tools/list`
    );
  }

  const props = matchedTool.inputSchema?.properties;
  if (!props || typeof props !== 'object') {
    throw new McpClientError(
      'SchemaMismatch',
      `Tool "${matchedTool.name}" has no inputSchema.properties`
    );
  }

  const entries = Object.entries(props);
  const repoProp =
    entries.find(([key]) => key === 'repoName' || key === 'repository') ??
    entries.find(([key, def]) => {
      const kl = key.toLowerCase();
      const dl = (def.description ?? '').toLowerCase();
      return kl.includes('repo') || dl.includes('owner/repo') || dl.includes('github repository');
    });

  if (!repoProp) {
    throw new McpClientError(
      'SchemaMismatch',
      `Tool "${matchedTool.name}" inputSchema is missing a repository argument`
    );
  }

  const args: Record<string, unknown> = {
    [repoProp[0]]: repoValue,
  };

  if (extraArgs?.question !== undefined) {
    const questionProp =
      entries.find(([key]) => key === 'question') ??
      entries.find(([key, def]) => {
        const kl = key.toLowerCase();
        const dl = (def.description ?? '').toLowerCase();
        return kl.includes('question') || dl.includes('question');
      });

    if (!questionProp) {
      throw new McpClientError(
        'SchemaMismatch',
        `Tool "${matchedTool.name}" inputSchema is missing a question argument`
      );
    }
    args[questionProp[0]] = extraArgs.question;
  }

  return { toolName: matchedTool.name, arguments: args };
}

