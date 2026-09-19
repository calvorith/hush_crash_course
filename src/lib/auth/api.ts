import { NextResponse } from 'next/server';
import type { User } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import type { Profile } from '@/lib/db/types';
import { needsTermsAcceptance } from '@/lib/terms';

type Authorized = { user: User; profile: Profile };
type Denied = { response: NextResponse };

/**
 * Route-handler equivalents of the page guards: they return a 401/403 response
 * instead of redirecting. Call sites narrow with `'response' in result`.
 */
export async function requireUserApi(): Promise<Authorized | Denied> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { response: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) };
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (!profile) {
    return { response: NextResponse.json({ error: 'Profile not found.' }, { status: 401 }) };
  }

  return { user, profile: profile as Profile };
}

/** Require a signed-in user who accepted the terms currently in force. */
export async function requireAcceptedUserApi(): Promise<Authorized | Denied> {
  const result = await requireUserApi();
  if ('response' in result) return result;

  if (needsTermsAcceptance(result.profile)) {
    return {
      response: NextResponse.json(
        { error: 'Accept the current terms before continuing.', termsUrl: '/terms/accept' },
        { status: 403 },
      ),
    };
  }

  return result;
}

export async function requireAdminApi(): Promise<Authorized | Denied> {
  const result = await requireAcceptedUserApi();
  if ('response' in result) return result;

  if (!result.profile.is_admin) {
    return { response: NextResponse.json({ error: 'Admins only.' }, { status: 403 }) };
  }

  return result;
}
