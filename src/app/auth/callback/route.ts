import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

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
    // Backing out of Google's consent screen is a decision, not a failure.
    // Sending them home rather than back to the sign-in page with a red box
    // avoids treating "I changed my mind" as something that went wrong.
    if (oauthError === 'access_denied') {
      return NextResponse.redirect(`${origin}/`);
    }

    // Anything else genuinely failed and the user needs to know why.
    const message = errorDescription ?? 'Google sign-in failed.';
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(message)}`);
  }

  if (!code) {
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent('No sign-in code was returned by Google.')}`,
    );
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    console.error('[auth/callback] code exchange failed:', error.message);
    return NextResponse.redirect(
      `${origin}/login?error=${encodeURIComponent('Could not complete sign-in. Please try again.')}`,
    );
  }

  // Keep the admin-search mirror in sync only from the verified Auth user.
  // Failure here should not turn a successful sign-in into a lockout.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user?.email) {
    const { error: profileError } = await supabaseAdmin()
      .from('profiles')
      .update({ login_email: user.email })
      .eq('id', user.id);
    if (profileError) {
      console.error('[auth/callback] could not sync login email:', profileError.message);
    }
  }

  return NextResponse.redirect(`${origin}${next}`);
}
