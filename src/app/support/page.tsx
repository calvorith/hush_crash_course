import Link from 'next/link';
import { getSession } from '@/lib/auth/guards';
import { env } from '@/lib/env';
import { SiteHeader } from '@/components/ui';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Support — Hush Crash Course' };

export default async function SupportPage() {
  const session = await getSession();
  const supportEmail = env.supportEmail;
  const mailto = supportEmail
    ? `mailto:${supportEmail}?subject=${encodeURIComponent('Hush Crash Course support')}`
    : null;

  return (
    <div className="min-h-screen">
      <SiteHeader signedIn={!!session} isAdmin={session?.profile.is_admin} />

      <main className="page-shell max-w-3xl">
        <p className="page-kicker">Support</p>
        <h1 className="page-title font-display text-3xl sm:text-4xl">How can we help?</h1>
        <p className="page-description">
          For payment, subscription, or Drive-access problems, send us the details below and
          we&apos;ll investigate without asking for your password or card number.
        </p>

        <section className="card card-hover mt-8 overflow-hidden p-5 sm:p-7">
          <div className="flex items-start gap-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-lg text-brand" aria-hidden>
              @
            </span>
            <div>
              <h2 className="section-heading">Email support</h2>
              <p className="mt-1 text-sm leading-6 text-muted">
                Tell us what happened and include enough detail for us to trace the issue.
              </p>
            </div>
          </div>
          {mailto ? (
            <>
              <a href={mailto} className="mt-6 inline-block font-semibold text-brand hover:underline">
                {supportEmail}
              </a>
              <p className="mt-2 max-w-xl text-sm leading-6 text-muted">
                Include your login email, course name, payment reference if relevant, and a short
                description of what happened.
              </p>
              <a href={mailto} className="btn-primary mt-5">
                Write an email
              </a>
            </>
          ) : (
            <p className="mt-3 text-sm text-amber-800">
              The support address is being configured. Please check back shortly.
            </p>
          )}
        </section>

        <div className="quiet-surface mt-6 p-5 text-sm text-muted sm:p-6">
          <p className="font-semibold text-ink">Keep your account safe</p>
          <ul className="mt-3 grid gap-3 sm:grid-cols-3">
            <li className="flex gap-2">
              <span className="font-semibold text-brand" aria-hidden>×</span>
              <span>Your password or Google sign-in code</span>
            </li>
            <li className="flex gap-2">
              <span className="font-semibold text-brand" aria-hidden>×</span>
              <span>Your full card number, PIN, or CVV</span>
            </li>
            <li className="flex gap-2">
              <span className="font-semibold text-brand" aria-hidden>×</span>
              <span>A service-account key or application secret</span>
            </li>
          </ul>
        </div>

        <p className="mt-8 text-sm text-muted">
          {session ? (
            <Link href="/dashboard" className="font-medium text-brand hover:underline">
              Return to your dashboard
            </Link>
          ) : (
            <Link href="/" className="font-medium text-brand hover:underline">
              Return to the home page
            </Link>
          )}
        </p>
      </main>
    </div>
  );
}
