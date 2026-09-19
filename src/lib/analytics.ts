import { supabaseAdmin } from '@/lib/supabase/admin';

export const FUNNEL_EVENTS = [
  'pricing_viewed',
  'sign_in_started',
  'checkout_started',
  'payment_completed',
  'drive_access_granted',
] as const;

export type FunnelEventName = (typeof FUNNEL_EVENTS)[number];

/**
 * Best-effort product telemetry. Analytics must never block checkout, payment
 * processing, or Drive access, so failures are logged and returned to callers
 * instead of being thrown into those critical paths.
 */
export async function recordAnalyticsEvent(params: {
  eventName: FunnelEventName;
  userId?: string | null;
  anonymousId?: string | null;
  productId?: string | null;
  path?: string | null;
  properties?: Record<string, string | number | boolean | null>;
  idempotencyKey?: string | null;
}): Promise<boolean> {
  const { error } = await supabaseAdmin().from('analytics_events').insert({
    event_name: params.eventName,
    user_id: params.userId ?? null,
    anonymous_id: params.anonymousId ?? null,
    product_id: params.productId ?? null,
    path: params.path?.slice(0, 500) ?? null,
    properties: params.properties ?? {},
    idempotency_key: params.idempotencyKey ?? null,
  });

  if (!error || error.code === '23505') return true;

  console.error(`[analytics] could not record ${params.eventName}:`, error.message);
  return false;
}
