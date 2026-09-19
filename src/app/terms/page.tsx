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

      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-5 sm:py-14">
        <h1 className="text-xl font-semibold sm:text-2xl">Terms of use</h1>
        <p className="mt-1.5 text-sm text-muted">Version {CURRENT_TERMS_VERSION}</p>

        <div className="mt-8">
          <TermsBody />
        </div>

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
