import { supabaseAdmin } from '@/lib/supabase/admin';
import { ProductManager } from './product-manager';
import type { Product } from '@/lib/db/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Products — Admin' };

export default async function AdminProductsPage() {
  const { data } = await supabaseAdmin().from('products').select('*').order('sort_order');

  // Live subscriber count per product, so the admin can see the blast radius
  // of a price change or deactivation before making it.
  const { data: subs } = await supabaseAdmin()
    .from('subscriptions')
    .select('product_id')
    .in('status', ['active', 'past_due']);

  const counts: Record<string, number> = {};
  for (const row of subs ?? []) {
    counts[row.product_id] = (counts[row.product_id] ?? 0) + 1;
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="page-kicker">Catalogue</p>
        <h1 className="page-title">Products</h1>
        <p className="page-description">
          A product needs a Paystack plan code and at least one Drive folder ID before it can be
          sold. Price changes here do not change existing Paystack plans — update the plan amount
          in Paystack too.
        </p>
      </div>

      <ProductManager initialProducts={(data ?? []) as Product[]} subscriberCounts={counts} />
    </div>
  );
}
