import Link from 'next/link';
import Image from 'next/image';
import { Suspense } from 'react';
import { GoogleSignInButton } from './google-signin-button';

export const metadata = { title: 'Sign in — Hush Crash Course' };

export default function LoginPage() {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-10 sm:px-5">
      <div aria-hidden className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/30 to-transparent" />
      <div className="w-full max-w-md">
        <Link href="/" className="group mx-auto mb-7 flex w-fit items-center gap-3 rounded-2xl">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line/80 bg-white shadow-panel transition group-hover:-translate-y-0.5 group-hover:shadow-lift">
            <Image
              src="/mark.png"
              alt=""
              width={512}
              height={512}
              priority
              className="h-9 w-9 object-contain"
            />
          </span>
          <span className="text-base font-semibold tracking-tight">Hush Crash Course</span>
        </Link>

        <main className="card p-6 sm:p-8">
          <p className="page-kicker">Welcome</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Pick up where you left off.
          </h1>
          <p className="mt-3 text-sm leading-6 text-muted">
            Sign in with the Google account where you want your course folders shared.
          </p>

          <Suspense fallback={<div className="mt-8 h-12" />}>
            <GoogleSignInButton />
          </Suspense>

          <div className="divider-label mt-7">Private by default</div>
          <p className="mt-4 text-xs leading-5 text-muted">
            New here? Your account is created automatically. We only receive your name and email —
            never access to your Drive, Gmail, contacts, or password.
          </p>
        </main>

        <p className="mt-5 text-center text-xs leading-5 text-muted">
          By continuing, you&apos;ll be asked to accept our{' '}
          <Link href="/terms" className="font-semibold text-brand hover:underline">
            terms of use
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
