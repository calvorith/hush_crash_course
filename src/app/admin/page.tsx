import Link from 'next/link';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/format';
import { formatDateTime } from '@/components/ui';
import { ReconcileButton } from './reconcile-button';
import type { Product, SyncLog } from '@/lib/db/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Admin — Hush Crash Course' };

export default async function AdminOverviewPage() {
  const db = supabaseAdmin();

  const [
    { count: activeCount },
    { count: pastDueCount },
    { count: cancelledCount },
    { count: liveGrantCount },
    { data: activeSubs },
    { data: recentLogs },
    { data: products },
  ] = await Promise.all([
    db.from('subscriptions').select('id', { count: 'exact', head: true }).eq('status', 'active'),
    db.from('subscriptions').select('id', { count: 'exact', head: true }).eq('status', 'past_due'),
    db.from('subscriptions').select('id', { count: 'exact', head: true }).eq('status', 'cancelled'),
    db.from('access_grants').select('id', { count: 'exact', head: true }).is('revoked_at', null),
    db.from('subscriptions').select('product:products(price_ngn)').eq('status', 'active'),
    db.from('sync_logs').select('*').order('created_at', { ascending: false }).limit(8),
    db.from('products').select('*').order('sort_order'),
  ]);

  type SubRow = { product: { price_ngn: number } | null };
  const mrr = ((activeSubs ?? []) as unknown as SubRow[]).reduce(
    (total, row) => total + (row.product?.price_ngn ?? 0),
    0,
  );

  // Products that cannot actually be sold yet.
  const misconfigured = ((products ?? []) as Product[]).filter(
    (p) => p.active && (!p.paystack_plan_code || p.drive_folder_ids.length === 0),
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold sm:text-2xl">Overview</h1>
        <ReconcileButton />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat label="Active subscriptions" value={activeCount ?? 0} />
        <Stat label="Payment failed" value={pastDueCount ?? 0} tone={pastDueCount ? 'warn' : undefined} />
        <Stat label="Cancelled (still in period)" value={cancelledCount ?? 0} />
        <Stat label="Live Drive grants" value={liveGrantCount ?? 0} />
      </div>

      <div className="card p-4 sm:p-5">
        <p className="text-sm text-muted">Monthly recurring revenue</p>
        <p className="mt-1 text-2xl font-semibold sm:text-3xl">{formatNaira(mrr)}</p>
        <p className="mt-1 text-xs text-muted">Sum of active subscription prices.</p>
      </div>

      {misconfigured.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
          <h2 className="font-medium text-amber-900">These products can&apos;t be sold yet</h2>
          <ul className="mt-2 space-y-1 text-sm text-amber-900">
            {misconfigured.map((p) => (
              <li key={p.id}>
                <strong>{p.name}</strong> — missing{' '}
                {[
                  !p.paystack_plan_code && 'Paystack plan code',
                  p.drive_folder_ids.length === 0 && 'Drive folder IDs',
                ]
                  .filter(Boolean)
                  .join(' and ')}
              </li>
            ))}
          </ul>
          <Link
            href="/admin/products"
            className="mt-3 inline-block text-sm font-medium text-amber-900 underline"
          >
            Fix in Products
          </Link>
        </div>
      )}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold sm:text-lg">Recent sync activity</h2>
          <Link href="/admin/logs" className="text-sm text-brand hover:underline">
            View all
          </Link>
        </div>

        {(recentLogs ?? []).length === 0 ? (
          <div className="rounded-xl border border-dashed border-line px-6 py-10 text-center text-sm text-muted">
            No sync activity yet.
          </div>
        ) : (
          <div className="card divide-y divide-line">
            {((recentLogs ?? []) as SyncLog[]).map((log) => (
              <div key={log.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-3 text-sm">
                <span className={`badge ${log.ok ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                  {log.action}
                </span>
                <span className="text-muted">{log.trigger}</span>
                <span className="min-w-0 flex-1 truncate">{log.detail}</span>
                <span className="text-xs text-muted">{formatDateTime(log.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'warn' }) {
  return (
    <div className={`card p-4 sm:p-5 ${tone === 'warn' && value > 0 ? 'border-amber-200 bg-amber-50' : ''}`}>
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold sm:text-3xl">{value}</p>
    </div>
  );
}
