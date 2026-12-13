import { describe, expect, it } from 'vitest';
import { McpClientError } from './mcp/mcpParser';
import { CircuitBreaker, withReadRetry } from './resilience';

describe('resilience', () => {
  it('opens circuit breaker after 3 consecutive failures for 60s and recovers after half-open success', () => {
    let now = 10_000;
    const breaker = new CircuitBreaker({
      failureThreshold: 3,
      openDurationMs: 60_000,
      now: () => now,
    });

    expect(breaker.canExecute()).toBe(true);
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.getState()).toBe('closed');

    breaker.recordFailure();
    expect(breaker.getState()).toBe('open');
    expect(breaker.canExecute()).toBe(false);

    now += 59_999;
    expect(breaker.canExecute()).toBe(false);

    now += 1;
    expect(breaker.getState()).toBe('half-open');
    expect(breaker.canExecute()).toBe(true);

    // Failure in half-open re-opens immediately
    breaker.recordFailure();
    expect(breaker.getState()).toBe('open');

    // Wait 60s again and succeed -> closes
    now += 60_000;
    expect(breaker.canExecute()).toBe(true);
    breaker.recordSuccess();
    expect(breaker.getState()).toBe('closed');
  });

  it('retries only Unavailable errors up to 2 times and does not retry RateLimited or Timeout', async () => {
    let attempts = 0;
    const val = await withReadRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          throw new McpClientError('Unavailable', 'HTTP 500');
        }
        return 'ok';
      },
      { maxRetries: 2, baseDelayMs: 1, sleep: async () => {} }
    );
    expect(val).toBe('ok');
    expect(attempts).toBe(3);

    let rateAttempts = 0;
    await expect(
      withReadRetry(
        async () => {
          rateAttempts += 1;
          throw new McpClientError('RateLimited', 'HTTP 429');
        },
        { maxRetries: 2, baseDelayMs: 1, sleep: async () => {} }
      )
    ).rejects.toMatchObject({ code: 'RateLimited' });
    expect(rateAttempts).toBe(1);

    let timeoutAttempts = 0;
    await expect(
      withReadRetry(
        async () => {
          timeoutAttempts += 1;
          throw new McpClientError('Timeout', 'Aborted');
        },
        { maxRetries: 2, baseDelayMs: 1, sleep: async () => {} }
      )
    ).rejects.toMatchObject({ code: 'Timeout' });
    expect(timeoutAttempts).toBe(1);
  });
});

