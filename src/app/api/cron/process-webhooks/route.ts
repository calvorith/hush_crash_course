import { NextResponse } from 'next/server';
import { isCronAuthorized } from '@/lib/auth/cron';
import { processWebhookQueue } from '@/lib/paystack/process-webhook';
import { errorMessage } from '@/lib/google/drive';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  try {
    const report = await processWebhookQueue({ limit: 25 });
    return NextResponse.json({ ok: report.errors.length === 0, report });
  } catch (error) {
    const message = errorMessage(error);
    console.error('[cron/process-webhooks] run failed:', message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return POST(request);
}
