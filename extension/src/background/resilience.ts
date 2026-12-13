import type { ProviderError } from '../shared/types';
import { McpClientError } from './mcp/mcpParser';

export const TIMEOUT_STRUCTURE_MS = 20_000;
export const TIMEOUT_DIAGRAM_MS = 20_000;
export const TIMEOUT_WIKI_MS = 30_000;
export const TIMEOUT_ASK_MS = 45_000;

export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  openDurationMs?: number;
  now?: () => number;
}

export class CircuitBreaker {
  private readonly failureThreshold: number;
  private readonly openDurationMs: number;
  private readonly now: () => number;

  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openedAt = 0;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 3;
    this.openDurationMs = options.openDurationMs ?? 60_000;
    this.now = options.now ?? (() => Date.now());
  }

  getState(): CircuitState {
    if (this.state === 'open' && this.now() - this.openedAt >= this.openDurationMs) {
      this.state = 'half-open';
    }
    return this.state;
  }

  canExecute(): boolean {
    return this.getState() !== 'open';
  }

  remainingOpenMs(): number {
    if (this.getState() !== 'open') return 0;
    return Math.max(0, this.openDurationMs - (this.now() - this.openedAt));
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.state = 'closed';
    this.openedAt = 0;
  }

  recordFailure(): void {
    if (this.getState() === 'half-open') {
      this.state = 'open';
      this.openedAt = this.now();
      this.consecutiveFailures = this.failureThreshold;
      return;
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.state = 'open';
      this.openedAt = this.now();
    }
  }
}

export function toProviderError(err: unknown): ProviderError {
  if (err instanceof McpClientError) {
    return err.toProviderError();
  }
  return {
    code: 'Unknown',
    message: err instanceof Error ? err.message : String(err),
  };
}

export function isRetryableReadError(err: ProviderError): boolean {
  return err.code === 'Unavailable';
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function withReadRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 300;
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const providerErr = toProviderError(err);
      if (attempt >= maxRetries || !isRetryableReadError(providerErr)) {
        throw err;
      }
      const delay = baseDelayMs * Math.pow(2, attempt);
      await sleep(delay);
    }
  }
  throw lastError;
}

export class SingleFlight {
  private readonly inFlight = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) return existing;

    const promise = fn().finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }
}
