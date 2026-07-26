import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/auth/api';
import { reconcileAllAccess } from '@/lib/access/sync';
import { errorMessage } from '@/lib/google/drive';

export const runtime = 'nodejs';
export const maxDuration = 300;

/** Run the reconciliation pass on demand from the admin dashboard. */
export async function POST() {
  const session = await requireAdminApi();
  if ('response' in session) return session.response;

  try {
    const report = await reconcileAllAccess('admin');
    return NextResponse.json({ ok: report.errors.length === 0, report });
  } catch (error) {
    return NextResponse.json({ ok: false, error: errorMessage(error) }, { status: 500 });
  }
}
