import Link from 'next/link';
import Image from 'next/image';
import type { SubscriptionStatus } from '@/lib/db/types';

export function StatusBadge({ status }: { status: SubscriptionStatus }) {
  const styles: Record<SubscriptionStatus, string> = {
    active: 'bg-emerald-50 text-emerald-700 ring-emerald-600/10',
    past_due: 'bg-amber-50 text-amber-700 ring-amber-600/10',
    cancelled: 'bg-slate-100 text-slate-600 ring-slate-600/10',
    expired: 'bg-slate-100 text-slate-500 ring-slate-500/10',
  };
  const labels: Record<SubscriptionStatus, string> = {
    active: 'Active',
    past_due: 'Payment failed',
    cancelled: 'Cancelled',
    expired: 'Expired',
  };

  return (
    <span className={`badge gap-1.5 ${styles[status]}`}>
      <span
        aria-hidden
        className={`h-1.5 w-1.5 rounded-full ${
          status === 'active'
            ? 'bg-emerald-500'
            : status === 'past_due'
              ? 'bg-amber-500'
              : 'bg-slate-400'
        }`}
      />
      {labels[status]}
    </span>
  );
}

export function SiteHeader({
  signedIn,
  isAdmin,
}: {
  signedIn: boolean;
  isAdmin?: boolean;
}) {
  return (
    <header className="sticky top-0 z-40 border-b border-line/80 bg-canvas/85 backdrop-blur-xl supports-[backdrop-filter]:bg-canvas/75">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:h-[72px] sm:px-5">
        <Link href="/" className="group flex items-center gap-2.5 rounded-xl">
          {/*
            The mark alone, not the full lockup: at this size the lockup's
            "CRASH COURSE by HUSH" lettering is an illegible smudge. The name is
            carried by live text beside it, which also stays selectable and
            readable to search engines.
          */}
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-line/80 bg-white shadow-sm transition group-hover:-translate-y-0.5 group-hover:shadow-md sm:h-10 sm:w-10">
            <Image
              src="/mark.png"
              alt=""
              width={512}
              height={512}
              priority
              className="h-7 w-7 object-contain sm:h-8 sm:w-8"
            />
          </span>
          <span className="text-sm font-semibold tracking-tight sm:text-[15px]">
            Hush Crash Course
          </span>
        </Link>
        <nav className="flex items-center gap-0.5 text-sm sm:gap-1.5">
          <Link href="/support" className="nav-link hidden sm:inline-flex">
            Support
          </Link>
          {signedIn ? (
            <>
              {isAdmin && (
                <Link href="/admin" className="nav-link">
                  Admin
                </Link>
              )}
              <Link href="/dashboard" className="btn-secondary px-3.5 sm:px-4">
                Dashboard
              </Link>
            </>
          ) : (
            <Link href="/login" className="btn-primary">
              Sign in with Google
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}

export function Alert({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'success' | 'warning' | 'error';
  children: React.ReactNode;
}) {
  const styles = {
    info: 'border-blue-200/80 bg-blue-50/80 text-blue-950',
    success: 'border-emerald-200/80 bg-emerald-50/80 text-emerald-950',
    warning: 'border-amber-200/80 bg-amber-50/80 text-amber-950',
    error: 'border-red-200/80 bg-red-50/80 text-red-950',
  }[tone];

  return (
    <div className={`flex gap-3 rounded-xl border px-4 py-3.5 text-sm shadow-sm ${styles}`} role="status">
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-current/10 text-xs font-bold" aria-hidden>
        {tone === 'success' ? '✓' : tone === 'error' ? '!' : tone === 'warning' ? '!' : 'i'}
      </span>
      <div className="min-w-0 flex-1 leading-6">{children}</div>
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="quiet-surface border-dashed px-6 py-12 text-center">
      <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-brand-soft text-brand" aria-hidden>
        ···
      </span>
      <p className="mt-3 text-sm font-semibold text-ink">{title}</p>
      {hint && <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-muted">{hint}</p>}
    </div>
  );
}

export function formatDate(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-NG', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-NG', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
