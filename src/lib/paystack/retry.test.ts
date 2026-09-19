import { describe, expect, it } from 'vitest';
import { webhookRetryDelayMs } from './retry';

describe('webhookRetryDelayMs', () => {
  it('uses exponential backoff', () => {
    expect(webhookRetryDelayMs(1)).toBe(30_000);
    expect(webhookRetryDelayMs(2)).toBe(60_000);
    expect(webhookRetryDelayMs(3)).toBe(120_000);
  });

  it('caps retries at one hour', () => {
    expect(webhookRetryDelayMs(20)).toBe(3_600_000);
  });
});
