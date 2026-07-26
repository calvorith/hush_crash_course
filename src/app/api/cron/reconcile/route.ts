import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { reconcileAllAccess } from '@/lib/access/sync';
import { env } from '@/lib/env';
import { errorMessage } from '@/lib/google/drive';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Reconciling every folder can take a while on a large catalogue. */
export const maxDuration = 300;

/**
 * Daily reconciliation endpoint.
 *
 * Called by pg_cron via pg_net (see 0003_cron_reconcile.sql), and usable by
 * hand for an immediate repair:
 *
 *   curl -X POST https://your-app/api/cron/reconcile \
 *        -H "Authorization: Bearer $CRON_SECRET"
 */
export async function POST(request: Request) {
  if (!isAuthorized(request)) {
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

function isAuthorized(request: Request): boolean {
  const header = request.headers.get('authorization') ?? '';
  const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!presented) return false;

  const a = Buffer.from(presented);
  const b = Buffer.from(env.cronSecret);
  return a.length === b.length && timingSafeEqual(a, b);
}
