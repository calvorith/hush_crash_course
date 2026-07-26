import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminApi } from '@/lib/auth/api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { syncUserAccess } from '@/lib/access/sync';
import { sendGoogleEmailChangedEmail } from '@/lib/email/send';
import { errorMessage } from '@/lib/google/drive';

export const runtime = 'nodejs';

const bodySchema = z.object({
  userId: z.string().uuid(),
  googleEmail: z.string().trim().email('Enter a valid email address.').max(254),
});

/**
 * Admin override for a subscriber's Drive delivery address.
 *
 * Sign-in is Google OAuth, so `profiles.google_email` normally mirrors the
 * account the student authenticated with and nobody needs to touch it. This is
 * the recovery path for the case that model can't handle on its own: a student
 * who subscribed on one Google account and needs the resources on another.
 * Without it the only fix would be hand-written SQL against production.
 *
 * The change re-syncs permissions immediately — old address revoked, new one
 * granted — via the same engine the webhook and cron use.
 */
export async function POST(request: Request) {
  const session = await requireAdminApi();
  if ('response' in session) return session.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid request.' },
      { status: 400 },
    );
  }

  const { userId } = parsed.data;
  const newEmail = parsed.data.googleEmail.toLowerCase();
  const db = supabaseAdmin();

  const { data: profile } = await db
    .from('profiles')
    .select('id, google_email')
    .eq('id', userId)
    .maybeSingle<{ id: string; google_email: string | null }>();

  if (!profile) {
    return NextResponse.json({ error: 'User not found.' }, { status: 404 });
  }

  const oldEmail = profile.google_email?.toLowerCase() ?? null;
  if (oldEmail === newEmail) {
    return NextResponse.json({ ok: true, unchanged: true });
  }

  const { data: clash } = await db
    .from('profiles')
    .select('id')
    .eq('google_email', newEmail)
    .neq('id', userId)
    .maybeSingle();

  if (clash) {
    return NextResponse.json(
      { error: 'That Google account is already linked to another subscriber.' },
      { status: 409 },
    );
  }

  const { error: updateError } = await db
    .from('profiles')
    .update({ google_email: newEmail })
    .eq('id', userId);

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  try {
    const result = await syncUserAccess({ userId, trigger: 'admin' });

    const { data: authUser } = await db.auth.admin.getUserById(userId);
    if (authUser.user?.email) {
      await sendGoogleEmailChangedEmail({ to: authUser.user.email, oldEmail, newEmail });
    }

    return NextResponse.json({
      ok: true,
      googleEmail: newEmail,
      granted: result.granted.length,
      revoked: result.revoked.length,
      errors: result.errors,
    });
  } catch (error) {
    // Saved either way; the nightly reconcile finishes the move.
    console.error('[admin/google-email] re-sync failed:', errorMessage(error));
    return NextResponse.json({
      ok: true,
      googleEmail: newEmail,
      warning:
        'Saved, but the Drive permission update did not complete. It will be corrected ' +
        'automatically within 24 hours, or run reconciliation now from the overview page.',
    });
  }
}
