import { NextResponse } from 'next/server';
import { reconcileAllAccess } from '@/lib/access/sync';
import { errorMessage } from '@/lib/google/drive';
import { isCronAuthorized } from '@/lib/auth/cron';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Reconciling every folder can take a while on a large catalogue. */
export const maxDuration = 300;

/**
 * Daily reconciliation endpoint.
 *
 * Called by pg_cron via pg_net (see supabase/schema.sql), and usable by
 * hand for an immediate repair:
 *
 *   curl -X POST https://your-app/api/cron/reconcile \
 *        -H "Authorization: Bearer $CRON_SECRET"
 */
export async function POST(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  try {
    const report = await reconcileAllAccess('cron');
    return NextResponse.json({ ok: report.errors.length === 0, report });
  } catch (error) {
    const message = errorMessage(error);
    console.error('[cron/reconcile] run failed:', message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

// Vercel Cron issues GETs, so accept both.
export async function GET(request: Request) {
  return POST(request);
}
