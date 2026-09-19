'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import { Alert } from '@/components/ui';
import { trackBrowserFunnelEvent } from '@/components/funnel-tracker';

export function GoogleSignInButton() {
  const searchParams = useSearchParams();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(searchParams.get('error'));

  // Preserve where the student was headed: a protected page they were bounced
  // from, or a product they picked on the landing page.
  const nextParam = searchParams.get('next');
  const product = searchParams.get('product');
  const next =
    nextParam ?? (product ? `/dashboard?product=${encodeURIComponent(product)}` : '/dashboard');

  async function signIn() {
    setSubmitting(true);
    setError(null);
    trackBrowserFunnelEvent('sign_in_started');

    const supabase = createSupabaseBrowserClient();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
        queryParams: {
          // Always show the account chooser. Which Google account they pick
          // decides where their paid resources land, so silently reusing
          // whichever session Google happens to have open is the wrong default.
          prompt: 'select_account',
        },
      },
    });

    if (oauthError) {
      setError(oauthError.message);
      setSubmitting(false);
    }
    // On success the browser navigates to Google; nothing more to do here.
  }

  return (
    <div className="mt-8">
      {error && (
        <div className="mb-4">
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      <button
        type="button"
        onClick={signIn}
        disabled={submitting}
        className="btn-secondary w-full py-3.5 text-[15px]"
      >
        <GoogleMark />
        {submitting ? 'Redirecting to Google…' : 'Continue with Google'}
      </button>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden focusable="false">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.91c1.7-1.57 2.69-3.88 2.69-6.62Z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.91-2.26c-.81.54-1.84.86-3.05.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.96 10.71a5.41 5.41 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3-2.33Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58Z"
      />
    </svg>
  );
}
