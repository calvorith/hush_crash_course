import { describe, expect, it } from 'vitest';
import { isEntitled } from '@/lib/access/sync';
import type { Subscription, SubscriptionStatus } from '@/lib/db/types';

const NOW = new Date('2026-09-19T12:00:00.000Z');

function subscription(
  status: SubscriptionStatus,
  overrides: Partial<Subscription> = {},
): Subscription {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    user_id: '00000000-0000-4000-8000-000000000002',
    product_id: '00000000-0000-4000-8000-000000000003',
    paystack_subscription_code: null,
    paystack_customer_code: null,
    paystack_email_token: null,
    status,
    current_period_end: null,
    past_due_since: null,
    cancelled_at: null,
    created_at: NOW.toISOString(),
    updated_at: NOW.toISOString(),
    ...overrides,
  };
}

describe('isEntitled', () => {
  it('allows active subscriptions through the one-day webhook slack', () => {
    expect(
      isEntitled(
        subscription('active', { current_period_end: '2026-09-18T12:00:00.000Z' }),
        NOW,
      ),
    ).toBe(true);
    expect(
      isEntitled(
        subscription('active', { current_period_end: '2026-09-18T11:59:59.999Z' }),
        NOW,
      ),
    ).toBe(false);
  });

  it('allows three days from the first failed payment', () => {
    expect(
      isEntitled(
        subscription('past_due', { past_due_since: '2026-09-16T12:00:00.000Z' }),
        NOW,
      ),
    ).toBe(true);
    expect(
      isEntitled(
        subscription('past_due', { past_due_since: '2026-09-16T11:59:59.999Z' }),
        NOW,
      ),
    ).toBe(false);
  });

  it('keeps cancelled subscriptions until the paid period ends', () => {
    expect(
      isEntitled(
        subscription('cancelled', { current_period_end: NOW.toISOString() }),
        NOW,
      ),
    ).toBe(true);
    expect(
      isEntitled(
        subscription('cancelled', { current_period_end: '2026-09-19T11:59:59.999Z' }),
        NOW,
      ),
    ).toBe(false);
  });

  it('never entitles an expired subscription', () => {
    expect(isEntitled(subscription('expired'), NOW)).toBe(false);
  });
});
