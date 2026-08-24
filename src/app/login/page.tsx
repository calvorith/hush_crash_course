import Link from 'next/link';
import Image from 'next/image';
import { Suspense } from 'react';
import { GoogleSignInButton } from './google-signin-button';

export const metadata = { title: 'Sign in — Hush Crash Course' };

export default function LoginPage() {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10 sm:px-5 sm:py-12">
      {/* Larger than the header — there is room here. The name is set as text
          rather than relying on the lockup's own lettering, which stays
          legible at any size. */}
      <Link href="/" className="mb-8 flex items-center gap-3">
        <Image
          src="/mark.png"
          alt=""
          width={512}
          height={512}
          priority
          className="h-12 w-12 object-contain sm:h-14 sm:w-14"
        />
        <span className="text-base font-semibold tracking-tight sm:text-lg">
          Hush Crash Course
        </span>
      </Link>

      <h1 className="text-xl font-semibold sm:text-2xl">Sign in with Google</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Your course folders are shared straight to the Google account you sign in with — so
        pick the account you actually read Drive on.
      </p>

      <Suspense fallback={<div className="mt-8 h-12" />}>
        <GoogleSignInButton />
      </Suspense>

      <p className="mt-8 text-xs leading-relaxed text-muted">
        New here? Signing in with Google creates your account automatically. We only ask Google
        for your name and email address — never access to your Drive, Gmail or contacts.
      </p>
      <p className="mt-3 text-xs leading-relaxed text-muted">
        You will be asked to accept our{' '}
        <Link href="/terms" className="font-medium text-brand hover:underline">
          terms of use
        </Link>{' '}
        the first time you sign in.
      </p>
    </div>
  );
}
