import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUserApi } from '@/lib/auth/api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { CURRENT_TERMS_VERSION } from '@/lib/terms';

export const runtime = 'nodejs';

const bodySchema = z.object({ version: z.string().min(1).max(64) });

/**
 * Record that the signed-in user accepted the terms.
 *
 * The point of this row is evidentiary, so it captures who, when, which version,
 * and from where. The version the client submits is checked against the server's
 * own constant — otherwise a crafted request could record acceptance of a
 * version that was never displayed, which would make the whole record
 * worthless.
 */
export async function POST(request: Request) {
  const session = await requireUserApi();
  if ('response' in session) return session.response;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  if (parsed.data.version !== CURRENT_TERMS_VERSION) {
    return NextResponse.json(
      { error: 'These terms are out of date. Reload the page and read the current version.' },
      { status: 409 },
    );
  }

  // x-forwarded-for is a comma-separated chain; the client is the first entry.
  const forwarded = request.headers.get('x-forwarded-for') ?? '';
  const ip =
    forwarded.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    null;

  const db = supabaseAdmin();
  const userAgent = request.headers.get('user-agent')?.slice(0, 500) ?? null;
  const acceptedAt = new Date().toISOString();

  // The permanent record goes first. If this insert fails we stop: letting the
  // profile say "accepted" with no evidence behind it is the one outcome worth
  // failing the request over.
  const { error: recordError } = await db.from('terms_acceptances').insert({
    user_id: session.user.id,
    email: session.user.email ?? null,
    google_email: session.profile.google_email,
    version: CURRENT_TERMS_VERSION,
    ip_address: ip,
    user_agent: userAgent,
    accepted_at: acceptedAt,
  });

  if (recordError) {
    console.error('[terms] could not write acceptance record:', recordError.message);
    return NextResponse.json({ error: 'Could not save your acceptance.' }, { status: 500 });
  }

  // Then the fast lookup used by the access gate. A failure here is recoverable
  // — the evidence is already stored, and the user simply gets asked again.
  const { error: profileError } = await db
    .from('profiles')
    .update({
      terms_accepted_at: acceptedAt,
      terms_version: CURRENT_TERMS_VERSION,
      terms_accepted_ip: ip,
      terms_user_agent: userAgent,
    })
    .eq('id', session.user.id);

  if (profileError) {
    console.error('[terms] could not update profile after acceptance:', profileError.message);
    return NextResponse.json({ error: 'Could not save your acceptance.' }, { status: 500 });
  }

  return NextResponse.json({ ok: true, version: CURRENT_TERMS_VERSION });
}
