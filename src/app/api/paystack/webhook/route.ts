import { after, NextResponse } from 'next/server';
import { processWebhookQueue } from '@/lib/paystack/process-webhook';
import {
  paystackEventKey,
  verifyWebhookSignature,
  type PaystackWebhookEvent,
} from '@/lib/paystack/client';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { errorMessage } from '@/lib/google/drive';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Authenticate, durably store, and acknowledge Paystack webhooks quickly.
 * Processing starts after the response and the cron worker retries failures.
 */
export async function POST(request: Request) {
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

  const eventKey = paystackEventKey(event, rawBody);
  const { error: insertError } = await supabaseAdmin().from('webhook_events').insert({
    event_key: eventKey,
    event_type: event.event,
    payload: event,
  });

  if (insertError) {
    if (insertError.code === '23505') {
      scheduleWebhookProcessing();
      return NextResponse.json({ received: true, duplicate: true });
    }

    console.error('[webhook] could not record event:', insertError.message);
    return NextResponse.json({ error: 'Could not queue event.' }, { status: 503 });
  }

  scheduleWebhookProcessing();
  return NextResponse.json({ received: true, queued: true });
}

function scheduleWebhookProcessing(): void {
  after(async () => {
    const report = await processWebhookQueue({ limit: 5 }).catch((error: unknown) => ({
      processed: 0,
      failed: 1,
      errors: [errorMessage(error)],
    }));

    if (report.errors.length > 0) {
      console.error('[webhook] after-response processing failed:', report.errors.join('; '));
    }
  });
}
