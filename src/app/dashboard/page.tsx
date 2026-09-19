import { requireUser } from '@/lib/auth/guards';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { SiteHeader, StatusBadge, EmptyState, Alert, formatDate } from '@/components/ui';
import { formatNaira } from '@/lib/format';
import { isEntitled } from '@/lib/access/sync';
import { SubscribeSection } from './subscribe-section';
import { CancelButton } from './cancel-button';
import { CheckoutProgress } from './checkout-progress';
import { UpdatePaymentMethodButton } from './update-payment-method-button';
import { folderUrl } from '@/lib/format';
import { GRACE_PERIOD_DAYS } from '@/lib/env';
import Link from 'next/link';
import type {
  AccessGrant,
  CheckoutAttempt,
  Product,
  PaymentReceipt,
  SubscriptionWithProduct,
} from '@/lib/db/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Dashboard — Hush Crash Course' };

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    checkout?: string;
    product?: string;
    reference?: string;
    trxref?: string;
  }>;
}) {
  const query = await searchParams;
  const { user, profile } = await requireUser();
  const supabase = await createSupabaseServerClient();

  const [
    { data: subsData },
    { data: productsData },
    { data: grantsData },
    { data: receiptsData },
  ] = await Promise.all([
    supabase
      .from('subscriptions')
      .select('*, product:products(id, name, slug, type, price_ngn, drive_folder_ids, contents)')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    supabase.from('products').select('*').eq('active', true).order('sort_order'),
    supabase.from('access_grants').select('*').eq('user_id', user.id).is('revoked_at', null),
    supabase
      .from('payment_receipts')
      .select('*')
      .eq('user_id', user.id)
      .order('paid_at', { ascending: false })
      .limit(3),
  ]);

  const subscriptions = (subsData ?? []) as SubscriptionWithProduct[];
  const products = (productsData ?? []) as Product[];
  const grants = (grantsData ?? []) as AccessGrant[];
  const receipts = (receiptsData ?? []) as PaymentReceipt[];

  const returnedReference = query.reference ?? query.trxref ?? null;
  let checkoutAttempt: Pick<
    CheckoutAttempt,
    'reference' | 'status' | 'payment_confirmed_at' | 'access_ready_at'
  > | null = null;

  if (query.checkout === 'complete') {
    let checkoutQuery = supabase
      .from('checkout_attempts')
      .select('reference,status,payment_confirmed_at,access_ready_at')
      .eq('user_id', user.id);

    checkoutQuery = returnedReference
      ? checkoutQuery.eq('reference', returnedReference)
      : checkoutQuery.order('created_at', { ascending: false }).limit(1);

    const { data } = await checkoutQuery.maybeSingle<
      Pick<
        CheckoutAttempt,
        'reference' | 'status' | 'payment_confirmed_at' | 'access_ready_at'
      >
    >();
    checkoutAttempt = data;
  }

  // A cancelled plan remains current through the period already paid for.
  // Grouping by actual entitlement avoids calling that access "history" early.
  const current = subscriptions.filter((s) => isEntitled(s));
  const history = subscriptions.filter((s) => !isEntitled(s));
  const ownedProductIds = new Set(current.map((s) => s.product_id));

  // Folders the user actually holds a Drive permission on right now, mapped to
  // the folder's real Drive name (captured when access was granted).
  const grantedFolders = new Map(grants.map((g) => [g.folder_id, g.folder_name]));

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn isAdmin={profile.is_admin} />

      <main className="page-shell max-w-4xl space-y-9 sm:space-y-11">
        <div className="flex items-center gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand text-lg font-semibold text-white shadow-button">
            {(profile.full_name ?? user.email ?? 'H').charAt(0).toUpperCase()}
          </span>
          <div>
            <p className="page-kicker">Learning dashboard</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
              {profile.full_name ? `Hi ${profile.full_name.split(' ')[0]}` : 'Your dashboard'}
            </h1>
            <p className="mt-1 text-sm text-muted">{user.email}</p>
          </div>
        </div>

        {query.checkout === 'complete' && (
          <CheckoutProgress
            reference={checkoutAttempt?.reference ?? returnedReference}
            initialAttempt={checkoutAttempt}
          />
        )}

        {!profile.google_email && (
          <Alert tone="warning">
            We could not verify which Google account should receive Drive access. Contact support
            before subscribing so we can correct it safely.
          </Alert>
        )}

        {/* ------------------------------------------------ active subscriptions */}
        <section>
          <div className="mb-4 flex items-end justify-between gap-3">
            <div>
              <p className="page-kicker">Current access</p>
              <h2 className="section-heading mt-1">Your subscriptions</h2>
            </div>
            {current.length > 0 && (
              <span className="text-xs font-medium text-muted">{current.length} active</span>
            )}
          </div>

          {current.length === 0 ? (
            <EmptyState
              title="No active subscriptions"
              hint="Pick a bundle or a single specialty below to get started."
            />
          ) : (
            <div className="space-y-4">
              {current.map((sub) => {
                // Label each link with the folder's actual Drive name rather
                // than the product's marketing copy. With nested folders a
                // bundle has one folder id but many `contents` entries, so
                // pairing the two lists positionally would mislabel links.
                const openable = (sub.product.drive_folder_ids ?? [])
                  .filter((folderId) => grantedFolders.has(folderId))
                  .map((folderId) => ({
                    folderId,
                    name: grantedFolders.get(folderId) ?? sub.product.name,
                  }));

                return (
                  <div key={sub.id} className="card card-hover relative overflow-hidden p-4 sm:p-5">
                    <span className="absolute inset-y-0 left-0 w-1 bg-brand/70" aria-hidden />
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2.5">
                          <h3 className="font-semibold">{sub.product.name}</h3>
                          <StatusBadge status={sub.status} />
                        </div>
                        <p className="mt-1 text-sm text-muted">
                          {formatNaira(sub.product.price_ngn)}/month ·{' '}
                          {billingSummary(sub)}
                        </p>
                      </div>
                      {sub.status !== 'cancelled' && (
                        <CancelButton subscriptionId={sub.id} productName={sub.product.name} />
                      )}
                    </div>

                    {sub.status === 'past_due' && (
                      <div className="mt-4">
                        <Alert tone="warning">
                          <p>
                            We couldn&apos;t take your renewal payment. Access continues during the
                            grace period while you replace the card securely through Paystack.
                          </p>
                          <div className="mt-3">
                            <UpdatePaymentMethodButton subscriptionId={sub.id} />
                          </div>
                        </Alert>
                      </div>
                    )}

                    {openable.length > 0 && (
                      <div className="mt-4 border-t border-line pt-4">
                        <p className="mb-2.5 text-xs font-medium uppercase tracking-wide text-muted">
                          Your folders
                        </p>
                        <ul className="grid gap-1.5 sm:grid-cols-2">
                          {openable.map(({ folderId, name }) => (
                            <li key={folderId}>
                              <a
                                href={folderUrl(folderId)}
                                target="_blank"
                                rel="noreferrer"
                                className="text-sm text-brand hover:underline"
                              >
                                {name} ↗
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {openable.length === 0 && isEntitled(sub) && (
                      <p className="mt-4 border-t border-line pt-4 text-sm text-muted">
                        Drive access is being set up. This usually takes under a minute.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {receipts.length > 0 && (
          <section>
            <div className="mb-4 flex items-end justify-between gap-3">
              <div>
                <p className="page-kicker">Billing</p>
                <h2 className="mt-1 section-heading">Recent receipts</h2>
              </div>
              <Link href="/receipts" className="text-sm text-brand hover:underline">
                View all
              </Link>
            </div>
            <div className="card divide-y divide-line">
              {receipts.map((receipt) => (
                <Link
                  key={receipt.id}
                  href={`/receipts/${receipt.id}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 transition-colors hover:bg-brand/[0.025]"
                >
                  <div>
                    <p className="text-sm font-medium">{receipt.product_name}</p>
                    <p className="text-xs text-muted">
                      Paid {formatDate(receipt.paid_at)} · {receipt.paystack_reference}
                    </p>
                  </div>
                  <span className="text-sm font-medium text-brand">
                    {formatNaira(receipt.amount_kobo / 100)}
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* ------------------------------------------------------ google email */}
        <section className="quiet-surface relative overflow-hidden p-5 sm:p-6">
          <span className="absolute right-5 top-5 flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft text-brand" aria-hidden>G</span>
          <p className="page-kicker">Delivery account</p>
          <h2 className="mt-1 section-heading">Where your folders go</h2>
          <p className="mt-1 text-sm text-muted">
            Course folders are shared with the Google account you signed in with.
          </p>
          <p className="mt-4 inline-flex rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold shadow-sm">{profile.google_email ?? user.email}</p>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Need your resources on a different Google account? Contact support and we&apos;ll
            move your existing subscription safely.
          </p>
        </section>

        {/* --------------------------------------------------------- subscribe */}
        <SubscribeSection
          products={products}
          ownedProductIds={[...ownedProductIds]}
          hasGoogleEmail={!!profile.google_email}
          preselectSlug={query.product ?? null}
        />

        {/* ----------------------------------------------------------- history */}
        {history.length > 0 && (
          <section>
            <p className="page-kicker">Past access</p>
            <h2 className="mb-4 mt-1 section-heading">History</h2>
            <div className="card divide-y divide-line">
              {history.map((sub) => (
                <div key={sub.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
                  <div>
                    <p className="text-sm font-medium">{sub.product.name}</p>
                    <p className="text-xs text-muted">
                      {sub.status === 'cancelled' ? 'Cancelled' : 'Expired'} ·{' '}
                      {sub.status === 'cancelled' && sub.current_period_end
                        ? `access ended ${formatDate(sub.current_period_end)}`
                        : `ended ${formatDate(sub.current_period_end ?? sub.updated_at)}`}
                    </p>
                  </div>
                  <StatusBadge status={sub.status} />
                </div>
              ))}
            </div>
          </section>
        )}

        <form action="/logout" method="post">
          <button type="submit" className="btn-secondary">
            Log out
          </button>
        </form>
      </main>
    </div>
  );
}

function billingSummary(sub: SubscriptionWithProduct): string {
  if (sub.status === 'past_due') {
    if (!sub.past_due_since) return 'Payment failed · grace-period end is being confirmed';
    const graceEnd = new Date(sub.past_due_since);
    graceEnd.setUTCDate(graceEnd.getUTCDate() + GRACE_PERIOD_DAYS);
    return `Payment failed ${formatDate(sub.past_due_since)} · access through ${formatDate(graceEnd.toISOString())}`;
  }

  if (sub.status === 'cancelled') {
    const cancelled = sub.cancelled_at ? `Cancelled ${formatDate(sub.cancelled_at)} · ` : '';
    return `${cancelled}no further charges · access through ${formatDate(sub.current_period_end)}`;
  }

  return sub.current_period_end
    ? `Next renewal ${formatDate(sub.current_period_end)}`
    : 'Renewal date is being confirmed';
}
