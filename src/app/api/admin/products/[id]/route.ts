import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/auth/api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { productSchema } from '@/lib/validation/product';

export const runtime = 'nodejs';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireAdminApi();
  if ('response' in session) return session.response;

  const parsed = productSchema.partial().safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid product.' },
      { status: 400 },
    );
  }

  const { data, error } = await supabaseAdmin()
    .from('products')
    .update(parsed.data)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    const conflict = error.code === '23505';
    return NextResponse.json(
      { error: conflict ? 'That slug or Paystack plan code is already in use.' : error.message },
      { status: conflict ? 409 : 500 },
    );
  }

  return NextResponse.json({ product: data });
}

/**
 * Deactivate rather than delete.
 *
 * Subscriptions reference products with ON DELETE RESTRICT, and deleting a
 * product would orphan the billing history of everyone who ever bought it.
 * Deactivating hides it from the landing page and blocks new checkouts while
 * leaving existing subscribers untouched.
 */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireAdminApi();
  if ('response' in session) return session.response;

  const db = supabaseAdmin();

  const { count } = await db
    .from('subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('product_id', id)
    .in('status', ['active', 'past_due']);

  const { error } = await db.from('products').update({ active: false }).eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({
    ok: true,
    deactivated: true,
    liveSubscribers: count ?? 0,
    message:
      (count ?? 0) > 0
        ? `Deactivated. ${count} live subscriber(s) keep access until their subscriptions end.`
        : 'Deactivated.',
  });
}
