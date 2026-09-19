import { NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { requireAcceptedUserApi } from '@/lib/auth/api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { initializeTransaction, nairaToKobo } from '@/lib/paystack/client';
import { recordAnalyticsEvent } from '@/lib/analytics';
import type { Product, Subscription } from '@/lib/db/types';

export const runtime = 'nodejs';

const bodySchema = z.object({ productId: z.string().uuid() });

/**
 * Start a Paystack subscription checkout and return the authorization URL.
 *
 * The user's Google email must already be on file — collecting it at signup
 * means we can grant Drive access the moment the charge succeeds, with no
 * second round trip to the student.
 */
export async function POST(request: Request) {
  const session = await requireAcceptedUserApi();
  if ('response' in session) return session.response;
  const { user, profile } = session;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'A valid productId is required.' }, { status: 400 });
  }

  if (!profile.google_email) {
    return NextResponse.json(
      { error: 'We could not verify a Drive delivery account. Please contact support.' },
      { status: 400 },
    );
  }

  const db = supabaseAdmin();

  const { data: product } = await db
    .from('products')
    .select('*')
    .eq('id', parsed.data.productId)
    .eq('active', true)
    .maybeSingle<Product>();

  if (!product) {
    return NextResponse.json({ error: 'That product is not available.' }, { status: 404 });
  }

  if (!product.paystack_plan_code) {
    return NextResponse.json(
      { error: `${product.name} is not set up for checkout yet. Please contact support.` },
      { status: 409 },
    );
  }

  // Already subscribed to this exact product?
  const { data: existing } = await db
    .from('subscriptions')
    .select('id, status')
    .eq('user_id', user.id)
    .eq('product_id', product.id)
    .in('status', ['active', 'past_due'])
    .maybeSingle<Pick<Subscription, 'id' | 'status'>>();

  if (existing) {
    return NextResponse.json(
      { error: `You already have an ${existing.status.replace('_', ' ')} subscription to ${product.name}.` },
      { status: 409 },
    );
  }

  // Warn about a bundle that subsumes an existing solo plan. v1 has no
  // proration, so the user is told to cancel the solo plan themselves.
  const overlap = await findOverlappingSubscriptions(user.id, product);

  // Reserve one checkout per user/product before calling Paystack. Without
  // this lock, two quick clicks can create two independently billable Paystack
  // subscriptions before either webhook has time to create the local row.
  const now = new Date();
  await db
    .from('checkout_attempts')
    .update({ status: 'expired' })
    .eq('user_id', user.id)
    .eq('product_id', product.id)
    .eq('status', 'pending')
    .lte('expires_at', now.toISOString());

  const { data: pending } = await db
    .from('checkout_attempts')
    .select('reference, authorization_url')
    .eq('user_id', user.id)
    .eq('product_id', product.id)
    .eq('status', 'pending')
    .gt('expires_at', now.toISOString())
    .maybeSingle<{ reference: string; authorization_url: string | null }>();

  if (pending?.authorization_url) {
    await recordAnalyticsEvent({
      eventName: 'checkout_started',
      userId: user.id,
      productId: product.id,
      path: '/dashboard',
      idempotencyKey: `checkout_started:${pending.reference}`,
    });
    return NextResponse.json({
      authorizationUrl: pending.authorization_url,
      reference: pending.reference,
      overlappingProducts: overlap,
      reused: true,
    });
  }

  if (pending) {
    return NextResponse.json(
      { error: 'Checkout is already being prepared. Please try again in a moment.' },
      { status: 409 },
    );
  }

  const reference = `hcc-${randomUUID()}`;
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  const { error: reservationError } = await db.from('checkout_attempts').insert({
    user_id: user.id,
    product_id: product.id,
    reference,
    amount_kobo: nairaToKobo(product.price_ngn),
    plan_code: product.paystack_plan_code,
    expires_at: expiresAt,
  });

  if (reservationError) {
    if (reservationError.code === '23505') {
      return NextResponse.json(
        { error: 'A checkout for this product is already open. Please try again in a moment.' },
        { status: 409 },
      );
    }
    console.error('[checkout] could not reserve checkout:', reservationError.message);
    return NextResponse.json({ error: 'Could not prepare checkout.' }, { status: 500 });
  }

  const transaction = await initializeTransaction({
    email: user.email!,
    amountKobo: nairaToKobo(product.price_ngn),
    planCode: product.paystack_plan_code,
    reference,
    // Derived from the request, so a student always returns to the origin they
    // paid from — production, a preview deployment, or localhost — regardless
    // of how NEXT_PUBLIC_SITE_URL is configured.
    callbackUrl: new URL('/dashboard?checkout=complete', request.url).toString(),
    metadata: {
      user_id: user.id,
      product_id: product.id,
      product_name: product.name,
      google_email: profile.google_email,
    },
  }).catch((error: Error) => error);

  if (transaction instanceof Error) {
    await db
      .from('checkout_attempts')
      .update({ status: 'failed' })
      .eq('reference', reference);
    console.error('[checkout] Paystack initialize failed:', transaction.message);
    return NextResponse.json(
      { error: 'Could not start checkout. Please try again in a moment.' },
      { status: 502 },
    );
  }

  const { error: checkoutUpdateError } = await db
    .from('checkout_attempts')
    .update({ authorization_url: transaction.authorization_url })
    .eq('reference', reference);
  if (checkoutUpdateError) {
    console.error('[checkout] could not save authorization URL:', checkoutUpdateError.message);
  }

  await recordAnalyticsEvent({
    eventName: 'checkout_started',
    userId: user.id,
    productId: product.id,
    path: '/dashboard',
    idempotencyKey: `checkout_started:${reference}`,
  });

  return NextResponse.json({
    authorizationUrl: transaction.authorization_url,
    reference: transaction.reference,
    overlappingProducts: overlap,
  });
}

/**
 * Existing live subscriptions whose folders are fully covered by the product
 * being bought — i.e. plans the user should now cancel.
 */
async function findOverlappingSubscriptions(
  userId: string,
  product: Product,
): Promise<{ id: string; name: string }[]> {
  if (product.type !== 'bundle') return [];

  const db = supabaseAdmin();
  const { data } = await db
    .from('subscriptions')
    .select('id, product:products(id, name, drive_folder_ids)')
    .eq('user_id', userId)
    .in('status', ['active', 'past_due']);

  // Coverage is declared on the product rather than inferred from folder ids.
  //
  // Folders are nested — a bundle points at `MB2/` while the Pathology solo
  // points at `MB2/Pathology/` — so the two id lists never intersect even
  // though the bundle fully supersedes the solo. Comparing sets used to work
  // under a flat layout and would now silently never fire, letting students pay
  // for both without a word of warning.
  const covered = new Set(product.covers_product_ids ?? []);

  // Folder-id containment still catches genuinely flat or hand-configured
  // products, so keep it as a secondary signal.
  const bundleFolders = new Set(product.drive_folder_ids ?? []);

  const overlapping: { id: string; name: string }[] = [];

  type Row = { id: string; product: Pick<Product, 'id' | 'name' | 'drive_folder_ids'> | null };
  for (const row of (data ?? []) as unknown as Row[]) {
    if (!row.product || row.product.id === product.id) continue;

    const declaredCover = covered.has(row.product.id);
    const folders = row.product.drive_folder_ids ?? [];
    const folderCover =
      bundleFolders.size > 0 &&
      folders.length > 0 &&
      folders.every((f) => bundleFolders.has(f));

    if (declaredCover || folderCover) {
      overlapping.push({ id: row.id, name: row.product.name });
    }
  }

  return overlapping;
}
