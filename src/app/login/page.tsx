import Link from 'next/link';
import Image from 'next/image';
import { Suspense } from 'react';
import { GoogleSignInButton } from './google-signin-button';

export const metadata = { title: 'Sign in — Hush Crash Course' };

export default function LoginPage() {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10 sm:px-5 sm:py-12">
      {/* Larger here than in the header — there is room, and the logo's own
          lettering only becomes legible above roughly 64px. */}
      <Link href="/" className="mb-8 flex items-center gap-3">
        <Image
          src="/logo.png"
          alt=""
          width={72}
          height={72}
          priority
          className="h-14 w-14 object-contain sm:h-[72px] sm:w-[72px]"
        />
        <span className="sr-only">Hush Crash Course</span>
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
    </div>
  );
}
