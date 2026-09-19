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
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-5 sm:py-10">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-sm text-muted">
              <Link href="/dashboard" className="hover:text-ink hover:underline">
                Dashboard
              </Link>{' '}
              / Receipts
            </p>
            <h1 className="mt-2 text-xl font-semibold sm:text-2xl">Payment receipts</h1>
            <p className="mt-1.5 text-sm text-muted">
              Proof of successful payments processed by Paystack.
            </p>
          </div>
          <span className="text-sm text-muted">{total} receipt(s)</span>
        </div>

        {receipts.length === 0 ? (
          <EmptyState title="No receipts yet" hint="Successful payments will appear here." />
        ) : (
          <div className="card divide-y divide-line">
            {receipts.map((receipt) => (
              <Link
                key={receipt.id}
                href={`/receipts/${receipt.id}`}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-gray-50"
              >
                <div>
                  <p className="text-sm font-medium">{receipt.product_name}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Paid {formatDate(receipt.paid_at)} · {receipt.paystack_reference}
                  </p>
                </div>
                <span className="font-medium text-brand">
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
