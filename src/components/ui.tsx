import Link from 'next/link';
import Image from 'next/image';
import type { SubscriptionStatus } from '@/lib/db/types';

export function StatusBadge({ status }: { status: SubscriptionStatus }) {
  const styles: Record<SubscriptionStatus, string> = {
    active: 'bg-emerald-50 text-emerald-700',
    past_due: 'bg-amber-50 text-amber-700',
    cancelled: 'bg-gray-100 text-gray-600',
    expired: 'bg-gray-100 text-gray-500',
  };
  const labels: Record<SubscriptionStatus, string> = {
    active: 'Active',
    past_due: 'Payment failed',
    cancelled: 'Cancelled',
    expired: 'Expired',
  };

  return <span className={`badge ${styles[status]}`}>{labels[status]}</span>;
}

export function SiteHeader({
  signedIn,
  isAdmin,
}: {
  signedIn: boolean;
  isAdmin?: boolean;
}) {
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-5 sm:py-4">
        <Link href="/" className="flex items-center gap-2.5">
          {/*
            The mark alone, not the full lockup: at this size the lockup's
            "CRASH COURSE by HUSH" lettering is an illegible smudge. The name is
            carried by live text beside it, which also stays selectable and
            readable to search engines.
          */}
          <Image
            src="/mark.png"
            alt=""
            width={512}
            height={512}
            priority
            className="h-7 w-7 object-contain sm:h-[34px] sm:w-[34px]"
          />
          <span className="text-sm font-semibold tracking-tight sm:text-[15px]">
            Hush Crash Course
          </span>
        </Link>
        <nav className="flex items-center gap-2 text-sm">
          <Link href="/support" className="px-2 py-2 text-muted hover:text-ink sm:px-3">
            Support
          </Link>
          {signedIn ? (
            <>
              {isAdmin && (
                <Link href="/admin" className="px-3 py-2 text-muted hover:text-ink">
                  Admin
                </Link>
              )}
              <Link href="/dashboard" className="btn-secondary">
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
    info: 'border-blue-200 bg-blue-50 text-blue-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    error: 'border-red-200 bg-red-50 text-red-900',
  }[tone];

  return (
    <div className={`rounded-lg border px-4 py-3 text-sm ${styles}`} role="status">
      {children}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-6 py-12 text-center">
      <p className="text-sm font-medium text-ink">{title}</p>
      {hint && <p className="mt-1 text-sm text-muted">{hint}</p>}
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
