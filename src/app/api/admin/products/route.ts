import { NextResponse } from 'next/server';
import { requireAdminApi } from '@/lib/auth/api';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { productSchema } from '@/lib/validation/product';

export const runtime = 'nodejs';

export async function GET() {
  const session = await requireAdminApi();
  if ('response' in session) return session.response;

  const { data, error } = await supabaseAdmin()
    .from('products')
    .select('*')
    .order('sort_order');

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ products: data });
}

export async function POST(request: Request) {
  const session = await requireAdminApi();
  if ('response' in session) return session.response;

  const parsed = productSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid product.' },
      { status: 400 },
    );
  }

  const { data, error } = await supabaseAdmin()
    .from('products')
    .insert({ ...parsed.data, paystack_plan_code: parsed.data.paystack_plan_code || null })
    .select()
    .single();

  if (error) {
    const conflict = error.code === '23505';
    return NextResponse.json(
      { error: conflict ? 'That slug or Paystack plan code is already in use.' : error.message },
      { status: conflict ? 409 : 500 },
    );
  }

  return NextResponse.json({ product: data }, { status: 201 });
}
