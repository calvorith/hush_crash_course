-- =============================================================================
-- Fix: the first admin could never be created.
--
-- `protect_is_admin` (from 0001) rejected any change to is_admin unless
-- `public.is_admin()` returned true. That function reads `auth.uid()`, which is
-- NULL for every server-side caller — the service-role key, the Supabase SQL
-- editor, SECURITY DEFINER functions. So the check failed closed for exactly
-- the callers that are allowed to do this, and there was no way to promote
-- anyone:
--
--     ERROR: is_admin may only be changed by an admin
--
-- The trigger's real job is narrower than it was written: stop an
-- *authenticated end user* from escalating their own row. Which rows a caller
-- may touch at all is already decided by RLS —  `profiles_update_own` limits
-- authenticated users to `id = auth.uid()`, and an anonymous caller matches no
-- row (`id = null` is never true). So a null `auth.uid()` means "trusted
-- server-side context", and the trigger should stand aside.
-- =============================================================================

create or replace function public.protect_is_admin()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.is_admin is distinct from old.is_admin then
    -- Only police requests that carry an end-user identity. Server-side
    -- callers (auth.uid() is null) are already gated by RLS and the fact that
    -- they hold the service-role key.
    if auth.uid() is not null and not public.is_admin() then
      raise exception 'is_admin may only be changed by an admin';
    end if;
  end if;

  return new;
end $$;
