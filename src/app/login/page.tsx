import Link from 'next/link';
import { Suspense } from 'react';
import { GoogleSignInButton } from './google-signin-button';

export const metadata = { title: 'Sign in — Hush Crash Course' };

export default function LoginPage() {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-12">
      <Link href="/" className="mb-8 text-[15px] font-semibold tracking-tight">
        Hush Crash Course
      </Link>

      <h1 className="text-2xl font-semibold">Sign in with Google</h1>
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
