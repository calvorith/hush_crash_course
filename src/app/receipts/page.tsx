import Link from 'next/link';
import { redirect } from 'next/navigation';
import { SiteHeader, EmptyState, formatDate } from '@/components/ui';
import { requireUser } from '@/lib/auth/guards';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { formatNaira } from '@/lib/format';
import type { PaymentReceipt } from '@/lib/db/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Payment receipts — Hush Crash Course' };

const PAGE_SIZE = 20;

export default async function ReceiptsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const query = await searchParams;
  const { user, profile } = await requireUser('/receipts');
  const page = positiveInteger(query.page);
  const from = (page - 1) * PAGE_SIZE;
  const supabase = await createSupabaseServerClient();

  const { data, count } = await supabase
    .from('payment_receipts')
    .select('*', { count: 'exact' })
    .eq('user_id', user.id)
    .order('paid_at', { ascending: false })
    .range(from, from + PAGE_SIZE - 1);

  const receipts = (data ?? []) as PaymentReceipt[];
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > pages) redirect(`/receipts?page=${pages}`);

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn isAdmin={profile.is_admin} />
      <main className="page-shell max-w-4xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="page-kicker">
              <Link href="/dashboard" className="hover:text-ink hover:underline">
                Dashboard
              </Link>{' '}
              / Receipts
            </p>
            <h1 className="page-title font-display text-3xl sm:text-4xl">Payment receipts</h1>
            <p className="page-description">
              Proof of successful payments processed by Paystack.
            </p>
          </div>
          <span className="badge bg-brand-soft text-brand">{total} receipt(s)</span>
        </div>

        {receipts.length === 0 ? (
          <EmptyState title="No receipts yet" hint="Successful payments will appear here." />
        ) : (
          <div className="card divide-y divide-line overflow-hidden">
            {receipts.map((receipt) => (
              <Link
                key={receipt.id}
                href={`/receipts/${receipt.id}`}
                className="group flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition hover:bg-brand/[0.025]"
              >
                <div>
                  <p className="text-sm font-semibold transition group-hover:text-brand">{receipt.product_name}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Paid {formatDate(receipt.paid_at)} · {receipt.paystack_reference}
                  </p>
                </div>
                <span className="rounded-full bg-brand-soft px-3 py-1.5 text-sm font-semibold text-brand">
                  {formatNaira(receipt.amount_kobo / 100)}
                </span>
              </Link>
            ))}
          </div>
        )}

        {pages > 1 && (
          <nav className="mt-6 flex items-center justify-between text-sm" aria-label="Receipts pages">
            {page > 1 ? (
              <Link href={`/receipts?page=${page - 1}`} className="btn-secondary">
                Previous
              </Link>
            ) : (
              <span />
            )}
            <span className="text-muted">
              Page {Math.min(page, pages)} of {pages}
            </span>
            {page < pages ? (
              <Link href={`/receipts?page=${page + 1}`} className="btn-secondary">
                Next
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </main>
    </div>
  );
}

function positiveInteger(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? '1', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}
