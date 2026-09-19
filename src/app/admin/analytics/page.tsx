import Link from 'next/link';
import { supabaseAdmin } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Funnel analytics — Admin' };

const STEPS = [
  {
    event: 'pricing_viewed',
    label: 'Pricing viewed',
    detail: 'The pricing section entered the visitor’s viewport.',
  },
  {
    event: 'sign_in_started',
    label: 'Sign-in started',
    detail: 'The visitor chose to continue with Google.',
  },
  {
    event: 'checkout_started',
    label: 'Checkout started',
    detail: 'A Paystack checkout session was successfully prepared.',
  },
  {
    event: 'payment_completed',
    label: 'Payment completed',
    detail: 'A signed successful-payment webhook was processed.',
  },
  {
    event: 'drive_access_granted',
    label: 'Drive access granted',
    detail: 'The post-payment access sync completed without errors.',
  },
] as const;

type FunnelRow = { event_name: string; actor_count: number; event_count: number };

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const query = await searchParams;
  const days = query.days === '7' || query.days === '90' ? Number(query.days) : 30;
  const { data, error } = await supabaseAdmin().rpc('analytics_funnel_summary', {
    p_days: days,
  });
  if (error) throw new Error(`Could not load funnel analytics: ${error.message}`);

  const byEvent = new Map(
    ((data ?? []) as FunnelRow[]).map((row) => [row.event_name, Number(row.actor_count)]),
  );
  const maximum = Math.max(1, ...STEPS.map((step) => byEvent.get(step.event) ?? 0));

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="page-kicker">Growth</p>
          <h1 className="page-title">Funnel analytics</h1>
          <p className="page-description">
            First-party counts only. No advertising tracker, IP address, or user-agent fingerprint
            is stored.
          </p>
        </div>
        <nav className="flex gap-1 rounded-xl border border-line bg-white p-1 shadow-sm" aria-label="Analytics period">
          {[7, 30, 90].map((option) => (
            <Link
              key={option}
              href={`/admin/analytics?days=${option}`}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                days === option ? 'bg-brand text-white shadow-sm' : 'text-muted hover:bg-canvas hover:text-ink'
              }`}
            >
              {option} days
            </Link>
          ))}
        </nav>
      </div>

      <div className="card divide-y divide-line">
        {STEPS.map((step, index) => {
          const actors = byEvent.get(step.event) ?? 0;
          const previous = index > 0 ? (byEvent.get(STEPS[index - 1].event) ?? 0) : null;
          const conversion = previous && previous > 0 ? Math.round((actors / previous) * 100) : null;

          return (
            <div key={step.event} className="p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">
                    <span className="mr-2 text-sm text-muted">{index + 1}.</span>
                    {step.label}
                  </p>
                  <p className="mt-1 text-xs text-muted">{step.detail}</p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-semibold">{actors.toLocaleString('en-NG')}</p>
                  <p className="text-xs text-muted">
                    unique actor{actors === 1 ? '' : 's'}
                    {conversion !== null ? ` · ${conversion}% from prior step` : ''}
                  </p>
                </div>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100">
                <div
                  className="h-full rounded-full bg-brand"
                  style={{ width: `${Math.max(actors > 0 ? 2 : 0, (actors / maximum) * 100)}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-xs leading-relaxed text-muted">
        These are stage-reach counts, not a person-by-person cohort report: a visitor is anonymous
        before sign-in and becomes an account afterwards. Data collection begins when this release
        is deployed, so the first period will be incomplete.
      </p>
    </div>
  );
}
