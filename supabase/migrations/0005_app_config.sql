-- =============================================================================
-- Move runtime config out of database-level settings and into a table.
--
-- The original design used `alter database postgres set app.foo = ...`, which
-- fails on Supabase with:
--
--     ERROR: 42501: permission denied to set parameter "app.admin_email"
--
-- The SQL editor connects as `postgres`, which is not the database owner on
-- managed Supabase projects, and the privilege cannot be granted. A table works
-- with ordinary permissions, takes effect immediately (no waiting for
-- connections to cycle, which was the other sharp edge of the GUC approach),
-- and is readable from the admin UI later if wanted.
-- =============================================================================

create schema if not exists private;

-- Keep this schema off the API surface. PostgREST only exposes schemas listed
-- in the project's "Exposed schemas" setting; `private` must never be added.
revoke all on schema private from anon, authenticated;

create table if not exists private.app_config (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

alter table private.app_config enable row level security;
-- Deliberately no policies: nothing reaches this table except the table owner
-- and the SECURITY DEFINER functions below.

revoke all on private.app_config from anon, authenticated;

comment on table private.app_config is
  'Runtime config for database-side jobs. Holds the cron shared secret — never expose this schema via PostgREST.';

-- -----------------------------------------------------------------------------
create or replace function private.config(p_key text)
returns text
language sql
stable
security definer
set search_path = private
as $$
  select value from private.app_config where key = p_key;
$$;

-- -----------------------------------------------------------------------------
-- Reconcile trigger, now reading from the table.
-- -----------------------------------------------------------------------------
create or replace function public.trigger_access_reconcile()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  site_url    text := private.config('site_url');
  cron_secret text := private.config('cron_secret');
begin
  if site_url is null or cron_secret is null then
    raise warning 'trigger_access_reconcile: site_url / cron_secret not configured in private.app_config; skipping';
    return;
  end if;

  perform net.http_post(
    url     := site_url || '/api/cron/reconcile',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || cron_secret
    ),
    body    := jsonb_build_object('trigger', 'cron'),
    timeout_milliseconds := 120000
  );
end $$;

-- -----------------------------------------------------------------------------
-- New-user hook: same change, plus the OAuth claim handling from 0004.
--
-- Auto-promotion is a convenience only. The reliable way to create an admin is
-- the explicit update in the README, run after signing in once.
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  admin_email    text  := private.config('admin_email');
  meta           jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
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

-- =============================================================================
-- Set your values.
--
-- Run this part at DEPLOY time, once you have a real URL. Until then the
-- nightly job logs a warning and does nothing, which is harmless.
--
--   insert into private.app_config (key, value) values
--     ('site_url',    'https://your-app.vercel.app'),
--     ('cron_secret', '<same value as the CRON_SECRET env var>')
--   on conflict (key) do update
--     set value = excluded.value, updated_at = now();
--
-- To check what is set (this prints the secret, so avoid it on a shared screen):
--
--   select key, updated_at from private.app_config;
-- =============================================================================
