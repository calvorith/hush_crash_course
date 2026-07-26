import { createHmac, timingSafeEqual } from 'crypto';
import { env } from '@/lib/env';

const PAYSTACK_API = 'https://api.paystack.co';

async function paystackFetch<T>(
  path: string,
  init: RequestInit & { method: 'GET' | 'POST' },
): Promise<T> {
  const res = await fetch(`${PAYSTACK_API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.paystackSecretKey}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
    cache: 'no-store',
  });

  const body = (await res.json().catch(() => null)) as
    | { status?: boolean; message?: string; data?: T }
    | null;

  if (!res.ok || !body?.status) {
    throw new Error(
      `Paystack ${init.method} ${path} failed (${res.status}): ${body?.message ?? 'unknown error'}`,
    );
  }

  return body.data as T;
}

export interface InitializeTransactionResult {
  authorization_url: string;
  access_code: string;
  reference: string;
}

/**
 * Start a subscription checkout.
 *
 * Passing `plan` makes Paystack create a subscription on successful charge and
 * handle renewals from then on. `metadata` carries our own ids back through the
 * webhook so we never have to guess which user/product a payment belongs to.
 */
export async function initializeTransaction(params: {
  email: string;
  amountKobo: number;
  planCode: string;
  callbackUrl: string;
  metadata: Record<string, unknown>;
}): Promise<InitializeTransactionResult> {
  return paystackFetch<InitializeTransactionResult>('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email: params.email,
      amount: params.amountKobo,
      plan: params.planCode,
      currency: 'NGN',
      callback_url: params.callbackUrl,
      metadata: params.metadata,
    }),
  });
}

export interface PaystackSubscription {
  id: number;
  subscription_code: string;
  email_token: string;
  status: string;
  next_payment_date: string | null;
  customer: { customer_code: string; email: string };
  plan: { plan_code: string; name: string };
}

export async function fetchSubscription(code: string): Promise<PaystackSubscription> {
  return paystackFetch<PaystackSubscription>(`/subscription/${encodeURIComponent(code)}`, {
    method: 'GET',
  });
}

/** Cancel a subscription. Paystack requires the subscription's email_token. */
export async function disableSubscription(code: string, emailToken: string): Promise<void> {
  await paystackFetch('/subscription/disable', {
    method: 'POST',
    body: JSON.stringify({ code, token: emailToken }),
  });
}

/**
 * Generate a one-off link the customer can use to manage/cancel the
 * subscription on Paystack's hosted page.
 */
export async function generateManageLink(code: string): Promise<string> {
  const data = await paystackFetch<{ link: string }>(
    `/subscription/${encodeURIComponent(code)}/manage/link`,
    { method: 'GET' },
  );
  return data.link;
}

/**
 * Verify the `x-paystack-signature` header: HMAC-SHA512 of the raw request body
 * keyed with the secret key. Compared in constant time.
 */
export function verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
  if (!signature) return false;

  const expected = createHmac('sha512', env.paystackSecretKey).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');

  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// -----------------------------------------------------------------------------
// Webhook payload shapes (only the fields we consume)
// -----------------------------------------------------------------------------
export interface PaystackWebhookEvent {
  event: string;
  data: {
    id?: number;
    reference?: string;
    status?: string;
    subscription_code?: string;
    email_token?: string;
    next_payment_date?: string | null;
    paid_at?: string | null;
    amount?: number;
    customer?: { customer_code?: string; email?: string };
    plan?: { plan_code?: string; name?: string };
    // Present on invoice.* events
    subscription?: {
      subscription_code?: string;
      next_payment_date?: string | null;
      status?: string;
    };
    metadata?: Record<string, unknown> | string | null;
    [key: string]: unknown;
  };
}

/**
 * Stable idempotency key for an event.
 *
 * Paystack does not send a dedicated event id header, so we derive one from the
 * event type plus the most specific identifier in the payload, falling back to
 * a hash of the whole body. Replays therefore collide on the unique index in
 * `webhook_events` and are skipped.
 */
export function paystackEventKey(event: PaystackWebhookEvent, rawBody: string): string {
  const d = event.data ?? {};
  const identifier =
    d.reference ??
    (d.id != null ? String(d.id) : undefined) ??
    d.subscription_code ??
    createHmac('sha256', 'paystack-event').update(rawBody).digest('hex').slice(0, 32);

  return `${event.event}:${identifier}`;
}

/** Paystack sometimes delivers metadata as a JSON string. */
export function parseMetadata(
  metadata: Record<string, unknown> | string | null | undefined,
): Record<string, unknown> {
  if (!metadata) return {};
  if (typeof metadata === 'string') {
    try {
      const parsed: unknown = JSON.parse(metadata);
      return typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return metadata;
}

// Currency formatting lives in `lib/format` so Client Components can use it
// without importing this server-only module.
export { formatNaira, nairaToKobo } from '@/lib/format';
