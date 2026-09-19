import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { cookies } from 'next/headers';

/**
 * `createServerClient` is overloaded and the deprecated get/set/remove overload
 * is declared first, so TypeScript won't contextually type these callbacks.
 * Annotating them explicitly keeps the file free of implicit `any`.
 */
type CookieToSet = { name: string; value: string; options: CookieOptions };

/**
 * Request-scoped Supabase client that reads the user's session from cookies.
 * Subject to RLS — this is what Server Components and Server Actions use.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Called from a Server Component, where cookies are read-only.
            // The middleware refreshes the session instead.
          }
        },
      },
    },
  );
}
