import { requireUser } from '@/lib/auth/guards';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { SiteHeader, StatusBadge, EmptyState, Alert, formatDate } from '@/components/ui';
import { formatNaira } from '@/lib/format';
import { isEntitled } from '@/lib/access/sync';
import { SubscribeSection } from './subscribe-section';
import { CancelButton } from './cancel-button';
import { folderUrl } from '@/lib/format';
import type { AccessGrant, Product, SubscriptionWithProduct } from '@/lib/db/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Dashboard — Hush Crash Course' };

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: { checkout?: string; product?: string };
}) {
  const { user, profile } = await requireUser();
  const supabase = createSupabaseServerClient();

  const [{ data: subsData }, { data: productsData }, { data: grantsData }] = await Promise.all([
    supabase
      .from('subscriptions')
      .select('*, product:products(id, name, slug, type, price_ngn, drive_folder_ids, contents)')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false }),
    supabase.from('products').select('*').eq('active', true).order('sort_order'),
    supabase.from('access_grants').select('*').eq('user_id', user.id).is('revoked_at', null),
  ]);

  const subscriptions = (subsData ?? []) as SubscriptionWithProduct[];
  const products = (productsData ?? []) as Product[];
  const grants = (grantsData ?? []) as AccessGrant[];

  const live = subscriptions.filter((s) => s.status === 'active' || s.status === 'past_due');
  const history = subscriptions.filter((s) => s.status === 'cancelled' || s.status === 'expired');
  const ownedProductIds = new Set(live.map((s) => s.product_id));

  // Folders the user actually holds a Drive permission on right now, mapped to
  // the folder's real Drive name (captured when access was granted).
  const grantedFolders = new Map(grants.map((g) => [g.folder_id, g.folder_name]));

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn isAdmin={profile.is_admin} />

      <main className="mx-auto max-w-4xl space-y-8 px-4 py-8 sm:space-y-10 sm:px-5 sm:py-10">
        <div>
          <h1 className="text-xl font-semibold sm:text-2xl">
            {profile.full_name ? `Hi ${profile.full_name.split(' ')[0]}` : 'Your dashboard'}
          </h1>
          <p className="mt-1.5 text-sm text-muted">{user.email}</p>
        </div>

        {searchParams.checkout === 'complete' && (
          <Alert tone="success">
            Payment received. Your Drive access is being set up now — refresh in a few seconds if
            your folders aren&apos;t listed yet.
          </Alert>
        )}

        {!profile.google_email && (
          <Alert tone="warning">
            Add the Google account that should receive Drive access before subscribing.
          </Alert>
        )}

        {/* ------------------------------------------------ active subscriptions */}
        <section>
          <h2 className="mb-4 text-base font-semibold sm:text-lg">Your subscriptions</h2>

          {live.length === 0 ? (
            <EmptyState
              title="No active subscriptions"
              hint="Pick a bundle or a single specialty below to get started."
            />
          ) : (
            <div className="space-y-4">
              {live.map((sub) => {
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
                  <div key={sub.id} className="card p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2.5">
                          <h3 className="font-semibold">{sub.product.name}</h3>
                          <StatusBadge status={sub.status} />
                        </div>
                        <p className="mt-1 text-sm text-muted">
                          {formatNaira(sub.product.price_ngn)}/month ·{' '}
                          {sub.status === 'past_due'
                            ? `Payment failed — access ends soon unless you renew`
                            : `Next billing ${formatDate(sub.current_period_end)}`}
                        </p>
                      </div>
                      <CancelButton subscriptionId={sub.id} productName={sub.product.name} />
                    </div>

                    {sub.status === 'past_due' && (
                      <div className="mt-4">
                        <Alert tone="warning">
                          We couldn&apos;t take your renewal payment. Access continues for a short
                          grace period — retry the payment from your bank or card issuer, or
                          resubscribe below.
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

        {/* ------------------------------------------------------ google email */}
        <section className="card p-4 sm:p-5">
          <h2 className="text-base font-semibold sm:text-lg">Where your folders go</h2>
          <p className="mt-1 text-sm text-muted">
            Course folders are shared with the Google account you signed in with.
          </p>
          <p className="mt-3 font-medium">{profile.google_email ?? user.email}</p>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Need your resources on a different Google account? Sign out and sign back in with
            that account — or contact support and we&apos;ll move your existing subscription
            across.
          </p>
        </section>

        {/* --------------------------------------------------------- subscribe */}
        <SubscribeSection
          products={products}
          ownedProductIds={[...ownedProductIds]}
          hasGoogleEmail={!!profile.google_email}
          preselectSlug={searchParams.product ?? null}
        />

        {/* ----------------------------------------------------------- history */}
        {history.length > 0 && (
          <section>
            <h2 className="mb-4 text-base font-semibold sm:text-lg">History</h2>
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
