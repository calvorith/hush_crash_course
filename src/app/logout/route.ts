import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type CookieToSet = { name: string; value: string; options: CookieOptions };

/**
 * Sign out and return to the landing page.
 *
 * Two things here are deliberate.
 *
 * The redirect target comes from `request.url`, not from NEXT_PUBLIC_SITE_URL.
 * Deriving it from the incoming request means logout lands on the same origin
 * the user is actually browsing — production, a Vercel preview deployment, or
 * localhost — with no environment variable to get wrong. A stale
 * NEXT_PUBLIC_SITE_URL pointing at localhost would otherwise bounce production
 * users to a dead address.
 *
 * The Supabase client writes its cookie changes straight onto the redirect
 * response. Clearing cookies via `next/headers` and then returning a separately
 * constructed NextResponse risks the sign-out cookies not travelling with the
 * redirect, leaving the user still signed in.
 */
export async function POST(request: Request) {
  const response = NextResponse.redirect(new URL('/', request.url), { status: 303 });
  const cookieStore = await cookies();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  await supabase.auth.signOut();
  return response;
}

/**
 * Browsers reach here by following a bookmark or a stray link. Without a GET
 * handler Next returns a bodyless 405, which renders as a blank page.
 */
export async function GET(request: Request) {
  return POST(request);
}
