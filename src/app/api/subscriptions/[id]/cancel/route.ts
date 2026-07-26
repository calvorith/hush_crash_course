import { NextResponse } from 'next/server';
import { requireUserApi } from '@/lib/auth/api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { disableSubscription, generateManageLink } from '@/lib/paystack/client';
import { errorMessage } from '@/lib/google/drive';
import type { Subscription } from '@/lib/db/types';

export const runtime = 'nodejs';

/**
 * Cancel a subscription.
 *
 * Access is deliberately NOT revoked here — the student paid through
 * `current_period_end`, and the reconcile job removes access after that date.
 */
export async function POST(_request: Request, { params }: { params: { id: string } }) {
  const session = await requireUserApi();
  if ('response' in session) return session.response;
  const { user } = session;

  const db = supabaseAdmin();

  const { data: sub } = await db
    .from('subscriptions')
    .select('*')
    .eq('id', params.id)
    .eq('user_id', user.id) // ownership check
    .maybeSingle<Subscription>();

  if (!sub) {
    return NextResponse.json({ error: 'Subscription not found.' }, { status: 404 });
  }

  if (sub.status === 'cancelled' || sub.status === 'expired') {
    return NextResponse.json({ error: 'That subscription is already cancelled.' }, { status: 409 });
  }

  // Tell Paystack to stop renewing. Needs the code and its email token; if we
  // are missing either, hand the user Paystack's own management page.
  if (sub.paystack_subscription_code && sub.paystack_email_token) {
    try {
      await disableSubscription(sub.paystack_subscription_code, sub.paystack_email_token);
    } catch (error) {
      console.error('[cancel] Paystack disable failed:', errorMessage(error));
      const link = await generateManageLink(sub.paystack_subscription_code).catch(() => null);
      return NextResponse.json(
        {
          error: 'We could not cancel this automatically.',
          manageUrl: link,
        },
        { status: 502 },
      );
    }
  } else if (sub.paystack_subscription_code) {
    const link = await generateManageLink(sub.paystack_subscription_code).catch(() => null);
    if (link) {
      return NextResponse.json({
        ok: false,
        manageUrl: link,
        message: 'Finish cancelling on the Paystack page — we will pick up the change automatically.',
      });
    }
  }

  const { error } = await db
    .from('subscriptions')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
    .eq('id', sub.id);

  if (error) {
    return NextResponse.json({ error: 'Cancelled at Paystack but could not update your record.' }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    accessUntil: sub.current_period_end,
    message: sub.current_period_end
      ? `Cancelled. You keep access until ${new Date(sub.current_period_end).toLocaleDateString('en-NG', { dateStyle: 'long' })}.`
      : 'Cancelled.',
  });
}
