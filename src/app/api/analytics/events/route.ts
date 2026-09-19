import { randomUUID } from 'crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAnalyticsEvent } from '@/lib/analytics';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';

const ANONYMOUS_COOKIE = 'hcc_anon_id';

const bodySchema = z.object({
  eventName: z.enum(['pricing_viewed', 'sign_in_started']),
  productId: z.string().uuid().nullable().optional(),
  path: z.string().max(500).optional(),
  idempotencyKey: z.string().uuid(),
});

export async function POST(request: Request) {
  // These events are created only by this app's browser UI. Reject cross-site
  // requests so another site cannot quietly pollute the funnel.
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid analytics event.' }, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const cookieStore = await cookies();
  const existingId = cookieStore.get(ANONYMOUS_COOKIE)?.value;
  const anonymousId = z.string().uuid().safeParse(existingId).success
    ? existingId!
    : randomUUID();

  await recordAnalyticsEvent({
    eventName: parsed.data.eventName,
    userId: user?.id ?? null,
    anonymousId: user ? null : anonymousId,
    productId: parsed.data.productId ?? null,
    path: parsed.data.path ?? null,
    idempotencyKey: `browser:${parsed.data.idempotencyKey}`,
  });

  const response = new NextResponse(null, { status: 202 });
  if (!user && anonymousId !== existingId) {
    response.cookies.set(ANONYMOUS_COOKIE, anonymousId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
  }

  return response;
}
