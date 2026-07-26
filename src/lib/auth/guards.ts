import { redirect } from 'next/navigation';
import type { User } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { Profile } from '@/lib/db/types';

export interface SessionContext {
  user: User;
  profile: Profile;
}

/** Current user + profile, or null when signed out. */
export async function getSession(): Promise<SessionContext | null> {
  const supabase = createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile) return null;
  return { user, profile: profile as Profile };
}

/** Redirects to login when signed out. */
export async function requireUser(redirectTo = '/dashboard'): Promise<SessionContext> {
  const session = await getSession();
  if (!session) redirect(`/login?next=${encodeURIComponent(redirectTo)}`);
  return session;
}

/** Redirects non-admins to their own dashboard. */
export async function requireAdmin(): Promise<SessionContext> {
  const session = await requireUser('/admin');
  if (!session.profile.is_admin) redirect('/dashboard');
  return session;
}
