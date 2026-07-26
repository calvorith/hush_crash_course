import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  fetchSubscription,
  parseMetadata,
  paystackEventKey,
  verifyWebhookSignature,
  type PaystackWebhookEvent,
} from '@/lib/paystack/client';
import { syncUserAccess } from '@/lib/access/sync';
import { sendPaymentFailedEmail } from '@/lib/email/send';
import { GRACE_PERIOD_DAYS } from '@/lib/env';
import { errorMessage } from '@/lib/google/drive';
import type { Product, Subscription, SubscriptionStatus } from '@/lib/db/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Paystack webhook.
 *
 * Contract with Paystack: acknowledge fast and always. A non-2xx triggers
 * retries, so we only return an error for a *signature* failure — anything that
 * goes wrong during processing is recorded on the event row and left for the
 * nightly reconcile to repair. Returning 500 for a transient Drive outage would
 * have Paystack replaying the charge event for days.
 */
export async function POST(request: Request) {
  // The signature is computed over the exact bytes sent, so read the raw body.
  const rawBody = await request.text();
  const signature = request.headers.get('x-paystack-signature');

  if (!verifyWebhookSignature(rawBody, signature)) {
    console.warn('[webhook] rejected: bad or missing signature');
    return NextResponse.json({ error: 'Invalid signature.' }, { status: 401 });
  }

  let event: PaystackWebhookEvent;
  try {
    event = JSON.parse(rawBody) as PaystackWebhookEvent;
  } catch {
    return NextResponse.json({ error: 'Malformed JSON.' }, { status: 400 });
  }

  const db = supabaseAdmin();
  const eventKey = paystackEventKey(event, rawBody);

  // ---------------------------------------------------------------------------
  // Idempotency: the unique index on event_key is the lock. If the insert
  // conflicts, another delivery of this exact event already claimed it.
  // ---------------------------------------------------------------------------
  const { error: insertError } = await db.from('webhook_events').insert({
    event_key: eventKey,
    event_type: event.event,
    payload: event,
  });

  if (insertError) {
    if (insertError.code === '23505') {
      return NextResponse.json({ received: true, duplicate: true });
    }
    console.error('[webhook] could not record event:', insertError.message);
    // Fall through and process anyway — losing the audit row is better than
    // dropping a paid subscription on the floor.
  }

  try {
    await processEvent(event);
    await db
      .from('webhook_events')
      .update({ processed_at: new Date().toISOString(), error: null })
      .eq('event_key', eventKey);
  } catch (error) {
    const message = errorMessage(error);
    console.error(`[webhook] processing ${event.event} failed:`, message);
    await db.from('webhook_events').update({ error: message }).eq('event_key', eventKey);
    // Still a 200 — see the note above.
  }

  return NextResponse.json({ received: true });
}

// =============================================================================
// event dispatch
// =============================================================================

async function processEvent(event: PaystackWebhookEvent): Promise<void> {
  switch (event.event) {
    case 'charge.success':
    case 'subscription.create':
      await handleActivation(event);
      break;

    case 'invoice.create':
    case 'invoice.update':
      // A successful renewal invoice pushes the period end forward.
      if (event.data.status === 'success' || event.data.paid_at) {
        await handleActivation(event);
      }
      break;

    case 'invoice.payment_failed':
      await handlePaymentFailed(event);
      break;

    case 'subscription.disable':
    case 'subscription.not_renew':
      await handleCancellation(event);
      break;

    default:
      // Recorded in webhook_events, intentionally not acted on.
      break;
  }
}

/**
 * Activate or renew. Upserts the subscription, then re-derives Drive access.
 */
async function handleActivation(event: PaystackWebhookEvent): Promise<void> {
  const data = event.data;

  const subscriptionCode = data.subscription_code ?? data.subscription?.subscription_code ?? null;
  const planCode = data.plan?.plan_code ?? null;
  const customerCode = data.customer?.customer_code ?? null;
  const customerEmail = data.customer?.email ?? null;
  const metadata = parseMetadata(data.metadata);

  // A one-off charge with no plan is not a subscription — nothing to grant.
  if (!planCode && !subscriptionCode) return;

  const { userId, product } = await resolveUserAndProduct({
    metadataUserId: typeof metadata.user_id === 'string' ? metadata.user_id : null,
    metadataProductId: typeof metadata.product_id === 'string' ? metadata.product_id : null,
    planCode,
    customerEmail,
    subscriptionCode,
  });

  if (!userId || !product) {
    throw new Error(
      `Could not attribute ${event.event} to a user/product ` +
        `(plan=${planCode ?? 'none'}, sub=${subscriptionCode ?? 'none'}, email=${customerEmail ?? 'none'})`,
    );
  }

  // Prefer the period end Paystack reports; otherwise assume a monthly cycle.
  let periodEnd =
    data.next_payment_date ?? data.subscription?.next_payment_date ?? null;
  let emailToken: string | null = data.email_token ?? null;

  // charge.success carries no next_payment_date — ask Paystack for the truth.
  if (subscriptionCode && (!periodEnd || !emailToken)) {
    try {
      const remote = await fetchSubscription(subscriptionCode);
      periodEnd = periodEnd ?? remote.next_payment_date;
      emailToken = emailToken ?? remote.email_token;
    } catch (error) {
      console.warn(`[webhook] could not fetch subscription ${subscriptionCode}:`, errorMessage(error));
    }
  }

  const currentPeriodEnd = periodEnd ? new Date(periodEnd) : addMonths(new Date(), 1);

  await upsertSubscription({
    userId,
    productId: product.id,
    subscriptionCode,
    customerCode,
    emailToken,
    status: 'active',
    currentPeriodEnd: currentPeriodEnd.toISOString(),
    clearPastDue: true,
  });

  await syncUserAccess({
    userId,
    trigger: 'webhook',
    notify: true,
    productNameHint: product.name,
  });
}

/**
 * Failed renewal → past_due, starting the grace-period clock. Access is NOT
 * revoked here; `isEntitled` keeps it for GRACE_PERIOD_DAYS and the nightly
 * reconcile removes it once that runs out.
 */
async function handlePaymentFailed(event: PaystackWebhookEvent): Promise<void> {
  const db = supabaseAdmin();
  const subscriptionCode =
    event.data.subscription_code ?? event.data.subscription?.subscription_code ?? null;
  if (!subscriptionCode) return;

  const { data: sub } = await db
    .from('subscriptions')
    .select('*, product:products(name)')
    .eq('paystack_subscription_code', subscriptionCode)
    .maybeSingle();

  if (!sub) {
    throw new Error(`invoice.payment_failed for unknown subscription ${subscriptionCode}`);
  }

  const row = sub as Subscription & { product: { name: string } | null };

  await db
    .from('subscriptions')
    .update({
      status: 'past_due' satisfies SubscriptionStatus,
      // Don't restart the clock on repeated failures for the same lapse.
      past_due_since: row.past_due_since ?? new Date().toISOString(),
    })
    .eq('id', row.id);

  const { data: authUser } = await db.auth.admin.getUserById(row.user_id);
  const { data: profile } = await db
    .from('profiles')
    .select('full_name')
    .eq('id', row.user_id)
    .maybeSingle();

  if (authUser.user?.email) {
    await sendPaymentFailedEmail({
      to: authUser.user.email,
      fullName: profile?.full_name ?? null,
      productName: row.product?.name ?? 'your subscription',
      graceDays: GRACE_PERIOD_DAYS,
    });
  }
}

/**
 * Cancellation. Access deliberately persists until current_period_end — the
 * student paid for that period. The reconcile job revokes it afterwards.
 */
async function handleCancellation(event: PaystackWebhookEvent): Promise<void> {
  const db = supabaseAdmin();
  const subscriptionCode =
    event.data.subscription_code ?? event.data.subscription?.subscription_code ?? null;
  if (!subscriptionCode) return;

  const { data: sub } = await db
    .from('subscriptions')
    .select('id, current_period_end')
    .eq('paystack_subscription_code', subscriptionCode)
    .maybeSingle<Pick<Subscription, 'id' | 'current_period_end'>>();

  if (!sub) {
    throw new Error(`${event.event} for unknown subscription ${subscriptionCode}`);
  }

  await db
    .from('subscriptions')
    .update({
      status: 'cancelled' satisfies SubscriptionStatus,
      cancelled_at: new Date().toISOString(),
    })
    .eq('id', sub.id);
}

// =============================================================================
// helpers
// =============================================================================

/**
 * Work out who paid and for what.
 *
 * Metadata set at checkout is authoritative. The fallbacks matter for renewal
 * invoices (Paystack does not echo the original metadata) and for subscriptions
 * created directly on the Paystack dashboard.
 */
async function resolveUserAndProduct(params: {
  metadataUserId: string | null;
  metadataProductId: string | null;
  planCode: string | null;
  customerEmail: string | null;
  subscriptionCode: string | null;
}): Promise<{ userId: string | null; product: Product | null }> {
  const db = supabaseAdmin();

  let product: Product | null = null;
  if (params.metadataProductId) {
    const { data } = await db
      .from('products')
      .select('*')
      .eq('id', params.metadataProductId)
      .maybeSingle<Product>();
    product = data ?? null;
  }
  if (!product && params.planCode) {
    const { data } = await db
      .from('products')
      .select('*')
      .eq('paystack_plan_code', params.planCode)
      .maybeSingle<Product>();
    product = data ?? null;
  }

  let userId: string | null = params.metadataUserId;

  if (!userId && params.subscriptionCode) {
    const { data } = await db
      .from('subscriptions')
      .select('user_id, product_id')
      .eq('paystack_subscription_code', params.subscriptionCode)
      .maybeSingle<{ user_id: string; product_id: string }>();

    if (data) {
      userId = data.user_id;
      if (!product) {
        const { data: p } = await db
          .from('products')
          .select('*')
          .eq('id', data.product_id)
          .maybeSingle<Product>();
        product = p ?? null;
      }
    }
  }

  // Last resort: match the Paystack customer's email to a login email.
  if (!userId && params.customerEmail) {
    userId = await findUserIdByEmail(params.customerEmail);
  }

  return { userId, product };
}

async function findUserIdByEmail(email: string): Promise<string | null> {
  const db = supabaseAdmin();
  const target = email.trim().toLowerCase();

  // listUsers is paginated; the auth admin API has no email filter.
  for (let page = 1; page <= 20; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error || data.users.length === 0) return null;

    const match = data.users.find((u) => u.email?.toLowerCase() === target);
    if (match) return match.id;

    if (data.users.length < 200) return null;
  }
  return null;
}

/**
 * Upsert on (user_id, product_id) rather than on the subscription code: a
 * student who resubscribes after expiring gets a new Paystack subscription code
 * but should reuse their existing row, keeping the history clean.
 */
async function upsertSubscription(params: {
  userId: string;
  productId: string;
  subscriptionCode: string | null;
  customerCode: string | null;
  emailToken: string | null;
  status: SubscriptionStatus;
  currentPeriodEnd: string;
  clearPastDue: boolean;
}): Promise<void> {
  const db = supabaseAdmin();

  const { data: existing } = await db
    .from('subscriptions')
    .select('id')
    .eq('user_id', params.userId)
    .eq('product_id', params.productId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ id: string }>();

  const payload = {
    user_id: params.userId,
    product_id: params.productId,
    paystack_subscription_code: params.subscriptionCode,
    paystack_customer_code: params.customerCode,
    paystack_email_token: params.emailToken,
    status: params.status,
    current_period_end: params.currentPeriodEnd,
    ...(params.clearPastDue ? { past_due_since: null, cancelled_at: null } : {}),
  };

  /**
   * Update payload that won't erase a Paystack code we already hold just
   * because this particular event didn't carry one. `past_due_since` and
   * `cancelled_at` are the deliberate exceptions — clearing those is the point
   * of a successful charge.
   */
  function nonNullUpdate(): Record<string, unknown> {
    const update: Record<string, unknown> = Object.fromEntries(
      Object.entries(payload).filter(([, value]) => value !== null),
    );
    if (params.clearPastDue) {
      update.past_due_since = null;
      update.cancelled_at = null;
    }
    return update;
  }

  if (existing) {
    const { error } = await db
      .from('subscriptions')
      .update(nonNullUpdate())
      .eq('id', existing.id);
    if (error) throw new Error(`subscription update failed: ${error.message}`);
    return;
  }

  const { error } = await db.from('subscriptions').insert(payload);
  if (!error) return;

  // Lost a race with the paired webhook.
  //
  // Paystack fires subscription.create and charge.success within milliseconds
  // of each other, and both land here. If they both read before either wrote,
  // the second insert trips `subscriptions_one_live_per_product`. The other
  // event has already created the row, so this is a success, not a failure —
  // fold into an update rather than throwing, which would otherwise record a
  // red error on a checkout that worked perfectly.
  if (error.code !== '23505') {
    throw new Error(`subscription insert failed: ${error.message}`);
  }

  const { data: winner } = await db
    .from('subscriptions')
    .select('id')
    .eq('user_id', params.userId)
    .eq('product_id', params.productId)
    .in('status', ['active', 'past_due'])
    .maybeSingle<{ id: string }>();

  if (!winner) {
    throw new Error(
      'subscription insert conflicted but no live row was found — ' +
        'the unique index and this query disagree',
    );
  }

  const { error: mergeError } = await db
    .from('subscriptions')
    .update(nonNullUpdate())
    .eq('id', winner.id);

  if (mergeError) {
    throw new Error(`subscription merge after race failed: ${mergeError.message}`);
  }
}

function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return next;
}
