import { supabaseAdmin } from '@/lib/supabase/admin';
import { StatusBadge, formatDate, formatDateTime } from '@/components/ui';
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

export default async function AdminSubscribersPage() {
  const db = supabaseAdmin();

  const [{ data: profiles }, { data: subs }, { data: grants }, { data: products }] =
    await Promise.all([
      db.from('profiles').select('*').order('created_at', { ascending: false }),
      db
        .from('subscriptions')
        .select('*, product:products(id, name, slug, type, price_ngn, drive_folder_ids, contents)')
        .order('created_at', { ascending: false }),
      db.from('access_grants').select('*').is('revoked_at', null),
      db.from('products').select('*').order('sort_order'),
    ]);

  // Login emails live in auth.users, not profiles.
  const { data: authList } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
  const loginEmails = new Map(authList.users.map((u) => [u.id, u.email ?? '—']));

  const subsByUser = new Map<string, SubscriptionWithProduct[]>();
  for (const sub of (subs ?? []) as SubscriptionWithProduct[]) {
    const list = subsByUser.get(sub.user_id) ?? [];
    list.push(sub);
    subsByUser.set(sub.user_id, list);
  }

  const grantsByUser = new Map<string, AccessGrant[]>();
  for (const grant of (grants ?? []) as AccessGrant[]) {
    const list = grantsByUser.get(grant.user_id) ?? [];
    list.push(grant);
    grantsByUser.set(grant.user_id, list);
  }

  // Permanent acceptance history, newest first. Read separately from the
  // profile columns: those show only the current version, while enforcement
  // needs the record of whatever version was in force at the time.
  const { data: acceptances } = await db
    .from('terms_acceptances')
    .select('*')
    .order('accepted_at', { ascending: false });

  const acceptancesByUser = new Map<string, TermsAcceptance[]>();
  for (const row of (acceptances ?? []) as TermsAcceptance[]) {
    const list = acceptancesByUser.get(row.user_id) ?? [];
    list.push(row);
    acceptancesByUser.set(row.user_id, list);
  }

  const allProfiles = (profiles ?? []) as Profile[];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold sm:text-2xl">Subscribers</h1>
        <p className="mt-1.5 text-sm text-muted">
          {allProfiles.length} registered account(s). Manual grants survive subscription lapses and
          are only removed by revoking them here.
        </p>
      </div>

      <div className="space-y-4">
        {allProfiles.map((profile) => {
          const userSubs = subsByUser.get(profile.id) ?? [];
          const userGrants = grantsByUser.get(profile.id) ?? [];
          const liveSubs = userSubs.filter(
            (s) => s.status === 'active' || s.status === 'past_due',
          );
          const adminGrants = userGrants.filter((g) => g.source === 'admin');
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
                  <p className="mt-1 text-sm text-muted">
                    Login: {loginEmails.get(profile.id) ?? '—'}
                  </p>
                  <p className="text-sm text-muted">
                    Drive:{' '}
                    {profile.google_email ?? (
                      <span className="text-amber-700">not set — cannot receive access</span>
                    )}
                  </p>
                </div>

                <div className="text-right text-sm text-muted">
                  <p>
                    {liveSubs.length} live subscription(s) · {userGrants.length} folder(s) shared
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
                      <span className="text-muted">
                        {sub.status === 'active'
                          ? `renews ${formatDate(sub.current_period_end)}`
                          : sub.status === 'past_due'
                            ? `failed ${formatDate(sub.past_due_since)}`
                            : `until ${formatDate(sub.current_period_end)}`}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Every version this person accepted, not just the current one.
                  Enforcing a breach means proving what was in force at the
                  time, so the full history is what matters here. */}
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

        {allProfiles.length === 0 && (
          <div className="rounded-xl border border-dashed border-line px-6 py-12 text-center text-sm text-muted">
            No accounts yet.
          </div>
        )}
      </div>
    </div>
  );
}
