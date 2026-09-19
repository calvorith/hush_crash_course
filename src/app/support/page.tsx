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

      <main className="mx-auto max-w-2xl px-4 py-10 sm:px-5 sm:py-14">
        <p className="text-xs font-medium uppercase tracking-wide text-brand">Support</p>
        <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">How can we help?</h1>
        <p className="mt-3 leading-relaxed text-muted">
          For payment, subscription, or Drive-access problems, send us the details below and
          we&apos;ll investigate without asking for your password or card number.
        </p>

        <section className="card mt-8 p-5 sm:p-6">
          <h2 className="font-semibold">Email support</h2>
          {mailto ? (
            <>
              <a href={mailto} className="mt-3 inline-block text-lg font-medium text-brand hover:underline">
                {supportEmail}
              </a>
              <p className="mt-2 text-sm text-muted">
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

        <div className="mt-8 rounded-xl bg-gray-50 p-5 text-sm text-muted">
          <p className="font-medium text-ink">Please never send:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>your password or Google sign-in code;</li>
            <li>your full card number, PIN, or CVV; or</li>
            <li>a service-account key or any application secret.</li>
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
