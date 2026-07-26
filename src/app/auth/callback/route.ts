import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * OAuth callback.
 *
 * Google redirects to Supabase, which redirects here with a one-time `code`.
 * Exchanging it sets the session cookie — this must happen in a Route Handler
 * (not a Server Component) because only handlers may write cookies.
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);

  const code = searchParams.get('code');
  const oauthError = searchParams.get('error');
  const errorDescription = searchParams.get('error_description');

  // Only ever redirect to a path on this origin — an attacker-supplied absolute
  // URL here would turn the callback into an open redirect.
  const requestedNext = searchParams.get('next') ?? '/dashboard';
  const next = requestedNext.startsWith('/') && !requestedNext.startsWith('//')
    ? requestedNext
    : '/dashboard';

  if (oauthError) {
    // The usual cause is the student closing Google's consent screen.
    const message =
      oauthError === 'access_denied'
        ? 'Sign-in was cancelled.'
        : errorDescription ?? 'Google sign-in failed.';
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(message)}`);
  }

  if (!code) {
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent('No sign-in code was returned by Google.')}`,
    );
  }

  const supabase = createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    console.error('[auth/callback] code exchange failed:', error.message);
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent('Could not complete sign-in. Please try again.')}`,
    );
  }

  return NextResponse.redirect(`${origin}${next}`);
}
