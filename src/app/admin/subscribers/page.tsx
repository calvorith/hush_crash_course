import Link from 'next/link';
import { redirect } from 'next/navigation';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { StatusBadge, formatDate, formatDateTime } from '@/components/ui';
import { isEntitled } from '@/lib/access/sync';
import { GRACE_PERIOD_DAYS } from '@/lib/env';
import { ManualAccessControls } from './manual-access-controls';
import type {
  AccessGrant,
  Product,
  Profile,
  SubscriptionWithProduct,
  TermsAcceptance,
} from '@/lib/db/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Subscribers — Admin' };

const PAGE_SIZE = 20;

export default async function AdminSubscribersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const params = await searchParams;
  const search = normalizeSearch(params.q);
  const requestedPage = positiveInteger(params.page);
  const from = (requestedPage - 1) * PAGE_SIZE;
  const db = supabaseAdmin();

  let profilesQuery = db
    .from('profiles')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, from + PAGE_SIZE - 1);

  if (search) {
    const pattern = `%${search}%`;
    profilesQuery = profilesQuery.or(
      `full_name.ilike.${pattern},login_email.ilike.${pattern},google_email.ilike.${pattern}`,
    );
  }

  const [{ data: profileRows, count, error }, { data: products }] = await Promise.all([
    profilesQuery,
    db.from('products').select('*').order('sort_order'),
  ]);

  if (error) throw new Error(`Could not load subscribers: ${error.message}`);

  const profiles = (profileRows ?? []) as Profile[];
  const userIds = profiles.map((profile) => profile.id);
  let subs: SubscriptionWithProduct[] = [];
  let grants: AccessGrant[] = [];
  let acceptances: TermsAcceptance[] = [];

  // Fetch only related rows for the current page. The old screen loaded every
  // subscription, grant, acceptance, and Auth user on every request.
  if (userIds.length > 0) {
    const [{ data: subRows }, { data: grantRows }, { data: acceptanceRows }] = await Promise.all([
      db
        .from('subscriptions')
        .select('*, product:products(id, name, slug, type, price_ngn, drive_folder_ids, contents)')
        .in('user_id', userIds)
        .order('created_at', { ascending: false }),
      db.from('access_grants').select('*').in('user_id', userIds).is('revoked_at', null),
      db
        .from('terms_acceptances')
        .select('*')
        .in('user_id', userIds)
        .order('accepted_at', { ascending: false }),
    ]);

    subs = (subRows ?? []) as SubscriptionWithProduct[];
    grants = (grantRows ?? []) as AccessGrant[];
    acceptances = (acceptanceRows ?? []) as TermsAcceptance[];
  }

  const subsByUser = groupByUser(subs);
  const grantsByUser = groupByUser(grants);
  const acceptancesByUser = groupByUser(acceptances);
  const total = count ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (requestedPage > pageCount) redirect(subscriberPageHref(pageCount, search));
  const page = Math.min(requestedPage, pageCount);
  const firstShown = total === 0 ? 0 : from + 1;
  const lastShown = Math.min(from + profiles.length, total);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold sm:text-2xl">Subscribers</h1>
        <p className="mt-1.5 text-sm text-muted">
          {search
            ? `${total} account(s) match “${search}”.`
            : `${total} registered account(s).`}{' '}
          Manual grants survive subscription lapses and are only removed here.
        </p>
      </div>

      <form method="get" className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <label htmlFor="subscriber-search" className="sr-only">
          Search subscribers
        </label>
        <input
          id="subscriber-search"
          type="search"
          name="q"
          defaultValue={search}
          placeholder="Search name, login email, or Drive email"
          maxLength={100}
          className="min-w-0 flex-1 rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none focus:border-brand"
        />
        <button type="submit" className="btn-primary">
          Search
        </button>
        {search && (
          <Link href="/admin/subscribers" className="btn-secondary text-center">
            Clear
          </Link>
        )}
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
        <p>
          Showing {firstShown}–{lastShown} of {total}
        </p>
        <p>
          Page {page} of {pageCount}
        </p>
      </div>

      <div className="space-y-4">
        {profiles.map((profile) => {
          const userSubs = subsByUser.get(profile.id) ?? [];
          const userGrants = grantsByUser.get(profile.id) ?? [];
          const currentSubs = userSubs.filter((subscription) => isEntitled(subscription));
          const adminGrants = userGrants.filter((grant) => grant.source === 'admin');
          const userAcceptances = acceptancesByUser.get(profile.id) ?? [];

          return (
            <div key={profile.id} className="card p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{profile.full_name ?? 'Unnamed'}</span>
                    {profile.is_admin && (
                      <span className="badge bg-brand-soft text-brand-dark">Admin</span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-muted">Login: {profile.login_email ?? '—'}</p>
                  <p className="text-sm text-muted">
                    Drive:{' '}
                    {profile.google_email ?? (
                      <span className="text-amber-700">not set — cannot receive access</span>
                    )}
                  </p>
                </div>

                <div className="text-right text-sm text-muted">
                  <p>
                    {currentSubs.length} current subscription(s) · {userGrants.length} folder(s)
                    shared
                  </p>
                  <p className="text-xs">Joined {formatDate(profile.created_at)}</p>
                </div>
              </div>

              {userSubs.length > 0 && (
                <div className="mt-4 space-y-1.5 border-t border-line pt-4">
                  {userSubs.map((sub) => (
                    <div key={sub.id} className="flex flex-wrap items-center gap-2 text-sm">
                      <StatusBadge status={sub.status} />
                      <span className="font-medium">{sub.product?.name ?? 'Unknown product'}</span>
                      <span className="text-muted">{adminBillingSummary(sub)}</span>
                    </div>
                  ))}
                </div>
              )}

              <details className="mt-4 border-t border-line pt-4">
                <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-muted">
                  Terms accepted ({userAcceptances.length})
                </summary>

                {userAcceptances.length === 0 ? (
                  <p className="mt-2 text-sm text-amber-700">
                    No acceptance on record — this account has not agreed to any version.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-1.5 text-sm">
                    {userAcceptances.map((row) => (
                      <li key={row.id} className="text-muted">
                        <span className="font-medium text-ink">v{row.version}</span>{' '}
                        {formatDateTime(row.accepted_at)}
                        {row.ip_address && <> · IP {row.ip_address}</>}
                        {row.user_agent && (
                          <span className="block truncate text-xs">{row.user_agent}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </details>

              {adminGrants.length > 0 && (
                <div className="mt-4 border-t border-line pt-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted">
                    Manual grants
                  </p>
                  <ul className="mt-1.5 space-y-1 text-sm">
                    {adminGrants.map((grant) => (
                      <li key={grant.id} className="font-mono text-xs text-muted">
                        {grant.folder_id}
                        {grant.note && <span className="font-sans"> — {grant.note}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mt-4 border-t border-line pt-4">
                <ManualAccessControls
                  userId={profile.id}
                  googleEmail={profile.google_email}
                  hasGoogleEmail={!!profile.google_email}
                  hasAdminGrants={adminGrants.length > 0}
                  products={(products ?? []) as Product[]}
                />
              </div>
            </div>
          );
        })}

        {profiles.length === 0 && (
          <div className="rounded-xl border border-dashed border-line px-6 py-12 text-center text-sm text-muted">
            {search ? 'No accounts match that search.' : 'No accounts yet.'}
          </div>
        )}
      </div>

      {pageCount > 1 && (
        <nav className="flex items-center justify-between" aria-label="Subscriber pages">
          {page > 1 ? (
            <Link href={subscriberPageHref(page - 1, search)} className="btn-secondary">
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-muted">
            Page {page} of {pageCount}
          </span>
          {page < pageCount ? (
            <Link href={subscriberPageHref(page + 1, search)} className="btn-secondary">
              Next
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}

function groupByUser<T extends { user_id: string }>(rows: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.user_id) ?? [];
    list.push(row);
    grouped.set(row.user_id, list);
  }
  return grouped;
}

function normalizeSearch(value: string | undefined): string {
  return (value ?? '')
    .trim()
    .slice(0, 100)
    .replace(/[^\p{L}\p{N}@.+\-\s]/gu, ' ')
    .replace(/\s+/g, ' ');
}

function positiveInteger(value: string | undefined): number {
  const parsed = Number.parseInt(value ?? '1', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function subscriberPageHref(page: number, search: string): string {
  const params = new URLSearchParams({ page: String(page) });
  if (search) params.set('q', search);
  return `/admin/subscribers?${params.toString()}`;
}

function adminBillingSummary(sub: SubscriptionWithProduct): string {
  if (sub.status === 'active') {
    return sub.current_period_end
      ? `renews ${formatDate(sub.current_period_end)}`
      : 'renewal date pending';
  }

  if (sub.status === 'past_due') {
    if (!sub.past_due_since) return 'payment failed · grace-period end pending';
    const graceEnd = new Date(sub.past_due_since);
    graceEnd.setUTCDate(graceEnd.getUTCDate() + GRACE_PERIOD_DAYS);
    return `failed ${formatDate(sub.past_due_since)} · access through ${formatDate(graceEnd.toISOString())}`;
  }

  if (sub.status === 'cancelled') {
    return `cancelled ${formatDate(sub.cancelled_at)} · no further charges · access through ${formatDate(sub.current_period_end)}`;
  }

  return `ended ${formatDate(sub.current_period_end ?? sub.updated_at)}`;
}
