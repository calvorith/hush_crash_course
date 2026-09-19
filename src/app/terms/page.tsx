import Link from 'next/link';
import { getSession } from '@/lib/auth/guards';
import { SiteHeader } from '@/components/ui';
import { TermsBody } from '@/components/terms-body';
import { CURRENT_TERMS_VERSION } from '@/lib/terms';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Terms of use — Hush Crash Course' };

/**
 * The public, always-readable copy of the terms.
 *
 * Kept separate from the acceptance flow so the wording can be linked to and
 * read by anyone — including someone deciding whether to subscribe — without
 * being asked to agree to anything.
 */
export default async function TermsPage() {
  const session = await getSession();

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn={!!session} isAdmin={session?.profile.is_admin} />

      <main className="page-shell max-w-3xl">
        <p className="page-kicker">The fine print, made readable</p>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="page-title font-display text-3xl sm:text-4xl">Terms of use</h1>
          <span className="badge bg-brand-soft text-brand">Version {CURRENT_TERMS_VERSION}</span>
        </div>
        <p className="page-description">
          The straightforward rules for using Hush Crash Course and protecting the material you
          receive.
        </p>

        <article className="card mt-8 p-5 sm:p-8">
          <TermsBody />
        </article>

        <p className="mt-10 text-sm text-muted">
          Questions about any of this?{' '}
          <Link href="/support" className="font-medium text-brand hover:underline">
            Get in touch
          </Link>{' '}
          before you subscribe.
        </p>
      </main>
    </div>
  );
}
