-- =============================================================================
-- Switch to Google OAuth as the only sign-in method.
--
-- The account a student signs in with IS the account that receives Drive
-- access, so `profiles.google_email` is now derived from the OAuth identity
-- rather than typed in by hand.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- One Google account per profile.
--
-- Under OAuth this is implied (auth.users.email is unique), but the admin
-- override can set google_email to something other than the login identity, and
-- two profiles pointing at one Google account would mean two subscriptions
-- fighting over the same Drive permissions.
-- -----------------------------------------------------------------------------
create unique index if not exists profiles_google_email_unique
  on public.profiles (google_email)
  where google_email is not null;

-- -----------------------------------------------------------------------------
-- Populate the profile from the Google identity.
--
-- Supabase stores the provider's claims in raw_user_meta_data. Google supplies
-- `email`, `full_name`/`name`, `avatar_url`/`picture`. We fall back to
-- auth.users.email, which is always populated.
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  admin_email text := current_setting('app.admin_email', true);
  meta        jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  resolved_email text;
begin
  resolved_email := coalesce(nullif(meta ->> 'email', ''), new.email);

  insert into public.profiles (id, full_name, google_email, is_admin)
  values (
    new.id,
    coalesce(
      nullif(meta ->> 'full_name', ''),
      nullif(meta ->> 'name', '')
    ),
    resolved_email::citext,
    admin_email is not null and lower(new.email) = lower(admin_email)
  )
  on conflict (id) do nothing;

  return new;
end $$;

-- -----------------------------------------------------------------------------
-- Backfill any profile created before this migration.
-- -----------------------------------------------------------------------------
update public.profiles p
   set google_email = u.email::citext
  from auth.users u
 where u.id = p.id
   and p.google_email is null
   and u.email is not null
   -- Skip anyone whose login email is already another profile's Drive email.
   and not exists (
     select 1 from public.profiles other
      where other.google_email = u.email::citext
        and other.id <> p.id
   );
