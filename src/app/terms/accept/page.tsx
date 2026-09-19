import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth/guards';
import { CURRENT_TERMS_VERSION, needsTermsAcceptance } from '@/lib/terms';
import { TermsBody } from '@/components/terms-body';
import { AcceptForm } from './accept-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Before you continue — Hush Crash Course' };

/**
 * The acceptance gate, shown on first sign-in and again whenever
 * CURRENT_TERMS_VERSION changes.
 *
 * Deliberately does NOT call requireUser(): that guard redirects here, so using
 * it would loop.
 */
export default async function AcceptTermsPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const query = await searchParams;
  const session = await getSession();
  if (!session) redirect('/login?next=/terms/accept');

  // Already agreed to this version — nothing to ask.
  if (!needsTermsAcceptance(session.profile)) {
    redirect(safeNext(query.next));
  }

  const isUpdate = !!session.profile.terms_accepted_at;

  return (
    <main className="page-shell max-w-3xl">
      <p className="page-kicker">One last step</p>
      <h1 className="page-title font-display text-3xl sm:text-4xl">
        {isUpdate ? 'Our terms have changed' : 'Before you continue'}
      </h1>
      <p className="page-description">
        {isUpdate
          ? 'We have updated the terms of use. Please read and accept the new version to carry on.'
          : 'Please read and accept the terms of use. You only need to do this once.'}
      </p>

      <div className="card mt-8 max-h-[48vh] overflow-y-auto p-5 sm:p-7">
        <TermsBody />
      </div>

      <AcceptForm next={safeNext(query.next)} version={CURRENT_TERMS_VERSION} />
    </main>
  );
}

/** Never redirect off-origin: this value comes from the query string. */
function safeNext(next: string | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return '/dashboard';
  if (next.startsWith('/terms/accept')) return '/dashboard';
  return next;
}
