import { describe, expect, it } from 'vitest';
import { checkoutProgressStage, type CheckoutProgressSnapshot } from './progress';

function attempt(
  overrides: Partial<CheckoutProgressSnapshot> = {},
): CheckoutProgressSnapshot {
  return {
    reference: 'hcc-test',
    status: 'pending',
    payment_confirmed_at: null,
    access_ready_at: null,
    ...overrides,
  };
}

describe('checkoutProgressStage', () => {
  it('moves from confirmation to Drive granting to ready', () => {
    expect(checkoutProgressStage(attempt())).toBe('confirming');
    expect(
      checkoutProgressStage(
        attempt({ status: 'completed', payment_confirmed_at: '2026-09-19T12:00:00Z' }),
      ),
    ).toBe('granting');
    expect(
      checkoutProgressStage(
        attempt({
          status: 'completed',
          payment_confirmed_at: '2026-09-19T12:00:00Z',
          access_ready_at: '2026-09-19T12:00:10Z',
        }),
      ),
    ).toBe('ready');
  });

  it('shows failed or expired attempts as needing attention', () => {
    expect(checkoutProgressStage(attempt({ status: 'failed' }))).toBe('failed');
    expect(checkoutProgressStage(attempt({ status: 'expired' }))).toBe('failed');
  });
});
