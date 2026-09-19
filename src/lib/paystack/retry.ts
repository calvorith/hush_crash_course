/** 30s, 1m, 2m, 4m ... capped at one hour. */
export function webhookRetryDelayMs(attemptCount: number): number {
  const exponent = Math.max(0, Math.min(attemptCount - 1, 10));
  return Math.min(60 * 60 * 1000, 30_000 * 2 ** exponent);
}
