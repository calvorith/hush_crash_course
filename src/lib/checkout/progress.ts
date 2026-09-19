import type { CheckoutAttemptStatus } from '@/lib/db/types';

export interface CheckoutProgressSnapshot {
  reference: string;
  status: CheckoutAttemptStatus;
  payment_confirmed_at: string | null;
  access_ready_at: string | null;
}

export type CheckoutProgressStage = 'confirming' | 'granting' | 'ready' | 'failed';

export function checkoutProgressStage(
  attempt: CheckoutProgressSnapshot | null,
): CheckoutProgressStage {
  if (attempt?.access_ready_at) return 'ready';
  if (attempt?.payment_confirmed_at || attempt?.status === 'completed') return 'granting';
  if (attempt?.status === 'failed' || attempt?.status === 'expired') return 'failed';
  return 'confirming';
}
