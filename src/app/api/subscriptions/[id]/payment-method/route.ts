import { NextResponse } from 'next/server';
import { requireUserApi } from '@/lib/auth/api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { generateUpdatePaymentMethodLink } from '@/lib/paystack/client';
import { errorMessage } from '@/lib/google/drive';
import type { Subscription } from '@/lib/db/types';

export const runtime = 'nodejs';

/** Return a short-lived Paystack-hosted link for replacing a failed card. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const session = await requireUserApi();
  if ('response' in session) return session.response;

  const { data: subscription } = await supabaseAdmin()
    .from('subscriptions')
    .select('id, user_id, status, paystack_subscription_code')
    .eq('id', id)
    .eq('user_id', session.user.id)
    .maybeSingle<Pick<Subscription, 'id' | 'user_id' | 'status' | 'paystack_subscription_code'>>();

  if (!subscription) {
    return NextResponse.json({ error: 'Subscription not found.' }, { status: 404 });
  }

  if (!['active', 'past_due'].includes(subscription.status)) {
    return NextResponse.json(
      { error: 'Only a current subscription can update its payment method.' },
      { status: 409 },
    );
  }

  if (!subscription.paystack_subscription_code) {
    return NextResponse.json(
      { error: 'This subscription needs support to update its payment method.' },
      { status: 409 },
    );
  }

  try {
    const url = await generateUpdatePaymentMethodLink(
      subscription.paystack_subscription_code,
    );
    return NextResponse.json({ url });
  } catch (error) {
    console.error('[payment-method] Paystack link generation failed:', errorMessage(error));
    return NextResponse.json(
      { error: 'Could not open the secure card update page. Please try again or contact support.' },
      { status: 502 },
    );
  }
}
