import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SiteHeader } from '@/components/ui';
import { requireUser } from '@/lib/auth/guards';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { formatNaira } from '@/lib/format';
import type { PaymentReceipt } from '@/lib/db/types';
import { PrintReceiptButton } from './print-button';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Payment receipt — Hush Crash Course' };

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, profile } = await requireUser(`/receipts/${id}`);
  const supabase = await createSupabaseServerClient();

  const { data } = await supabase
    .from('payment_receipts')
    .select('*')
    .eq('id', id)
    .eq('user_id', user.id)
    .maybeSingle();

  if (!data) notFound();
  const receipt = data as PaymentReceipt;
  const displayNumber = `HCC-${receipt.id.slice(0, 8).toUpperCase()}`;

  return (
    <div className="min-h-screen print:bg-white">
      <div className="print:hidden">
        <SiteHeader signedIn isAdmin={profile.is_admin} />
      </div>

      <main className="page-shell max-w-3xl print:max-w-none print:p-0">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <Link href="/receipts" className="text-sm text-brand hover:underline">
            ← All receipts
          </Link>
          <PrintReceiptButton />
        </div>

        <article className="card relative overflow-hidden p-6 sm:p-9 print:border-0 print:shadow-none">
          <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand via-accent to-brand-light" />
          <div className="flex flex-wrap items-start justify-between gap-6 border-b border-line pb-7">
            <div>
              <p className="page-kicker">Hush Crash Course</p>
              <h1 className="mt-2 font-display text-3xl font-semibold">Payment receipt</h1>
              <p className="mt-1 text-sm text-muted">Receipt {displayNumber}</p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">Amount paid</p>
              <p className="mt-1 font-display text-3xl font-semibold text-brand">
                {formatNaira(receipt.amount_kobo / 100)}
              </p>
              <p className="text-xs text-muted">{receipt.currency}</p>
            </div>
          </div>

          <dl className="grid gap-x-8 gap-y-5 py-7 sm:grid-cols-2">
            <ReceiptField label="Product" value={receipt.product_name} />
            <ReceiptField label="Paid on" value={formatReceiptDate(receipt.paid_at)} />
            <ReceiptField label="Paystack reference" value={receipt.paystack_reference} mono />
            <ReceiptField
              label="Payment channel"
              value={receipt.channel ? sentenceCase(receipt.channel) : 'Not supplied'}
            />
            {receipt.service_period_start && (
              <ReceiptField
                label="Service period starts"
                value={formatReceiptDate(receipt.service_period_start)}
              />
            )}
            {receipt.service_period_end && (
              <ReceiptField
                label="Service period ends"
                value={formatReceiptDate(receipt.service_period_end)}
              />
            )}
            {receipt.paystack_receipt_number && (
              <ReceiptField
                label="Paystack receipt number"
                value={receipt.paystack_receipt_number}
                mono
              />
            )}
          </dl>

          <p className="border-t border-line pt-5 text-xs leading-relaxed text-muted">
            This receipt confirms a successful payment recorded by Hush Crash Course and processed
            securely by Paystack. It is not a tax invoice. Keep the Paystack reference when
            contacting support about this payment.
          </p>
        </article>
      </main>
    </div>
  );
}

function ReceiptField({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="quiet-surface p-3.5">
      <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">{label}</dt>
      <dd className={`mt-1 text-sm ${mono ? 'break-all font-mono' : 'font-medium'}`}>{value}</dd>
    </div>
  );
}

function formatReceiptDate(value: string): string {
  return new Date(value).toLocaleString('en-NG', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

function sentenceCase(value: string): string {
  return value.replaceAll('_', ' ').replace(/^./, (character) => character.toUpperCase());
}
