import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  fetchSubscription,
  parseMetadata,
  type PaystackWebhookEvent,
} from '@/lib/paystack/client';
import { syncUserAccess } from '@/lib/access/sync';
import { sendPaymentFailedEmail } from '@/lib/email/send';
import { GRACE_PERIOD_DAYS } from '@/lib/env';
import { errorMessage } from '@/lib/google/drive';
import { webhookRetryDelayMs } from '@/lib/paystack/retry';
import { recordAnalyticsEvent } from '@/lib/analytics';
import type { Product, Subscription, SubscriptionStatus } from '@/lib/db/types';

interface QueuedWebhookEvent {
  id: string;
  event_key: string;
  payload: PaystackWebhookEvent;
  attempt_count: number;
}

export interface WebhookQueueReport {
  processed: number;
  failed: number;
  errors: string[];
}

/** Process atomically claimed events. Safe to run concurrently. */
export async function processWebhookQueue(
  options: { limit?: number } = {},
): Promise<WebhookQueueReport> {
  const db = supabaseAdmin();
  const { data, error } = await db.rpc('claim_webhook_events', {
    p_limit: options.limit ?? 10,
  });
  if (error) throw new Error(`could not claim webhook events: ${error.message}`);

  const report: WebhookQueueReport = { processed: 0, failed: 0, errors: [] };
  for (const row of (data ?? []) as QueuedWebhookEvent[]) {
    try {
      await processEvent(row.payload);
      const { error: completeError } = await db
        .from('webhook_events')
        .update({
          processed_at: new Date().toISOString(),
          processing_started_at: null,
          next_attempt_at: null,
          error: null,
        })
        .eq('id', row.id);
      if (completeError) throw new Error(`could not mark event complete: ${completeError.message}`);
      report.processed += 1;
    } catch (processingError) {
      const message = errorMessage(processingError);
      const nextAttempt = new Date(
        Date.now() + webhookRetryDelayMs(row.attempt_count),
      ).toISOString();
      const { error: retryError } = await db
        .from('webhook_events')
        .update({
          error: message,
          processing_started_at: null,
          next_attempt_at: nextAttempt,
        })
        .eq('id', row.id);

      report.failed += 1;
      report.errors.push(
        `${row.event_key}: ${message}` +
          (retryError ? `; could not schedule retry: ${retryError.message}` : ''),
      );
    }
  }

  return report;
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
  const db = supabaseAdmin();
  const data = event.data;

  const subscriptionCode = data.subscription_code ?? data.subscription?.subscription_code ?? null;
  const planCode = data.plan?.plan_code ?? null;
  const customerCode = data.customer?.customer_code ?? null;
  const customerEmail = data.customer?.email ?? null;
  const metadata = parseMetadata(data.metadata);
  const reference = data.reference ?? data.transaction?.reference ?? null;
  const paidAmount = data.amount ?? data.transaction?.amount;

  const { data: checkoutAttempt } = reference
    ? await db
        .from('checkout_attempts')
        .select(
          'user_id, product_id, amount_kobo, plan_code, completed_at, payment_confirmed_at',
        )
        .eq('reference', reference)
        .maybeSingle<{
          user_id: string;
          product_id: string;
          amount_kobo: number;
          plan_code: string;
          completed_at: string | null;
          payment_confirmed_at: string | null;
        }>()
    : { data: null };

  if (checkoutAttempt && typeof paidAmount === 'number' && paidAmount !== checkoutAttempt.amount_kobo) {
    throw new Error(
      `Payment amount mismatch for ${reference}: expected ${checkoutAttempt.amount_kobo}, got ${paidAmount}`,
    );
  }
  if (checkoutAttempt && planCode && planCode !== checkoutAttempt.plan_code) {
    throw new Error(
      `Payment plan mismatch for ${reference}: expected ${checkoutAttempt.plan_code}, got ${planCode}`,
    );
  }

  // A one-off charge with no plan is not a subscription — nothing to grant.
  if (!planCode && !subscriptionCode) return;

  const { userId, product } = await resolveUserAndProduct({
    metadataUserId:
      checkoutAttempt?.user_id ??
      (typeof metadata.user_id === 'string' ? metadata.user_id : null),
    metadataProductId:
      checkoutAttempt?.product_id ??
      (typeof metadata.product_id === 'string' ? metadata.product_id : null),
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

  const subscriptionId = await upsertSubscription({
    userId,
    productId: product.id,
    subscriptionCode,
    customerCode,
    emailToken,
    status: 'active',
    currentPeriodEnd: currentPeriodEnd.toISOString(),
    clearPastDue: true,
  });

  await recordPaymentReceipt({
    event,
    userId,
    productId: product.id,
    productName: product.name,
    subscriptionId,
    currentPeriodEnd: currentPeriodEnd.toISOString(),
  });

  if (reference) {
    await recordAnalyticsEvent({
      eventName: 'payment_completed',
      userId,
      productId: product.id,
      idempotencyKey: `payment_completed:${reference}`,
    });
  }

  if (reference && checkoutAttempt) {
    const confirmedAt = checkoutAttempt.payment_confirmed_at ?? new Date().toISOString();
    const { error: confirmationError } = await db
      .from('checkout_attempts')
      .update({
        status: 'completed',
        completed_at: checkoutAttempt.completed_at ?? confirmedAt,
        payment_confirmed_at: confirmedAt,
      })
      .eq('reference', reference);
    if (confirmationError) {
      throw new Error(`could not record payment confirmation: ${confirmationError.message}`);
    }
  }

  const syncResult = await syncUserAccess({
    userId,
    trigger: 'webhook',
    notify: true,
    productNameHint: product.name,
  });

  if (syncResult.errors.length > 0) {
    throw new Error(`Drive access is not ready: ${syncResult.errors.join('; ')}`);
  }

  if (reference) {
    await recordAnalyticsEvent({
      eventName: 'drive_access_granted',
      userId,
      productId: product.id,
      idempotencyKey: `drive_access_granted:${reference}`,
    });
  }

  if (reference && checkoutAttempt) {
    const { error: readyError } = await db
      .from('checkout_attempts')
      .update({ access_ready_at: new Date().toISOString() })
      .eq('reference', reference);
    if (readyError) throw new Error(`could not record access readiness: ${readyError.message}`);
  }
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
  const { data, error } = await db
    .from('profiles')
    .select('id')
    .eq('login_email', target)
    .maybeSingle<{ id: string }>();

  if (error) {
    console.error('[webhook] login email lookup failed:', error.message);
    return null;
  }
  return data?.id ?? null;
}

/**
 * Renew an existing live row. A resubscription after cancellation or expiry
 * creates a new row so billing history remains an actual lifecycle history.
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
}): Promise<string> {
  const db = supabaseAdmin();

  const { data: existing } = await db
    .from('subscriptions')
    .select('id')
    .eq('user_id', params.userId)
    .eq('product_id', params.productId)
    .in('status', ['active', 'past_due'])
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
    return existing.id;
  }

  const { data: inserted, error } = await db
    .from('subscriptions')
    .insert(payload)
    .select('id')
    .single<{ id: string }>();
  if (!error) return inserted.id;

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

  return winner.id;
}

async function recordPaymentReceipt(params: {
  event: PaystackWebhookEvent;
  userId: string;
  productId: string;
  productName: string;
  subscriptionId: string;
  currentPeriodEnd: string;
}): Promise<void> {
  const data = params.event.data;
  const transaction = data.transaction;
  const reference = data.reference ?? transaction?.reference ?? null;
  const amountKobo = data.amount ?? transaction?.amount ?? null;

  // subscription.create describes the subscription but not necessarily a
  // charge. Its paired charge.success event supplies the receipt instead.
  if (!reference || !amountKobo || amountKobo <= 0) return;

  const paidAt = data.paid_at ?? transaction?.paid_at ?? new Date().toISOString();
  const { error } = await supabaseAdmin().from('payment_receipts').upsert(
    {
      user_id: params.userId,
      product_id: params.productId,
      product_name: params.productName,
      subscription_id: params.subscriptionId,
      paystack_reference: reference,
      paystack_transaction_id:
        data.id != null
          ? String(data.id)
          : transaction?.id != null
            ? String(transaction.id)
            : null,
      paystack_receipt_number:
        data.receipt_number ?? transaction?.receipt_number ?? null,
      amount_kobo: amountKobo,
      currency: (data.currency ?? transaction?.currency ?? 'NGN').toUpperCase(),
      channel: data.channel ?? transaction?.channel ?? null,
      paid_at: paidAt,
      service_period_start: data.period_start ?? paidAt,
      service_period_end: data.period_end ?? params.currentPeriodEnd,
    },
    { onConflict: 'paystack_reference' },
  );

  if (error) throw new Error(`payment receipt write failed: ${error.message}`);
}

function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return next;
}
