-- Hush Crash Course — complete database schema
--
-- Current-state snapshot for tables, indexes, functions, triggers, row-level
-- security and scheduled jobs. Versioned changes live in supabase/migrations;
-- keep this snapshot aligned with every new migration.
--
-- It is idempotent — safe to re-run after editing. Existing data is preserved.
--
-- AFTERWARDS, two manual steps (both explained at the bottom of this file):
--   1. Sign in to the app with Google, then promote yourself to admin.
--   2. At deploy time, fill in private.app_config so the cron job can reach you.
-- =============================================================================


-- =============================================================================
-- 1. EXTENSIONS
-- =============================================================================
create extension if not exists "pgcrypto";   -- gen_random_uuid()
create extension if not exists "citext";     -- case-insensitive email columns

-- pg_cron and pg_net drive the nightly reconciliation. If they are not enabled
-- for this project the rest of the schema still installs cleanly; enable them
-- under Database -> Extensions and re-run.
do $$
begin
  create extension if not exists pg_cron;
  create extension if not exists pg_net;
exception when others then
  raise warning 'Could not create pg_cron / pg_net (%). Enable them under Database -> Extensions, then re-run this file.', sqlerrm;
end $$;


-- =============================================================================
-- 2. ENUMS
-- =============================================================================
do $$ begin
  create type product_type as enum ('bundle', 'solo');
exception when duplicate_object then null; end $$;

do $$ begin
  create type subscription_status as enum ('active', 'past_due', 'cancelled', 'expired');
exception when duplicate_object then null; end $$;

do $$ begin
  create type grant_source as enum ('subscription', 'admin');
exception when duplicate_object then null; end $$;


-- =============================================================================
-- 3. PRIVATE CONFIG
--
-- Values the database itself needs at runtime. A table rather than
-- `alter database ... set`, because Supabase's SQL editor connects as a role
-- that is not the database owner and rejects that with
-- "42501: permission denied to set parameter". A table also takes effect
-- immediately instead of waiting for pooled connections to cycle.
--
-- The `private` schema must never be added to the project's exposed schemas.
-- =============================================================================
create schema if not exists private;
revoke all on schema private from anon, authenticated;

create table if not exists private.app_config (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);

alter table private.app_config enable row level security;
-- No policies by design: only the table owner and the SECURITY DEFINER
-- functions below can read this.
revoke all on private.app_config from anon, authenticated;

comment on table private.app_config is
  'Runtime config for database-side jobs. Holds the cron shared secret — never expose this schema via PostgREST.';

create or replace function private.config(p_key text)
returns text
language sql
stable
security definer
set search_path = private
as $$
  select value from private.app_config where key = p_key;
$$;


-- =============================================================================
-- 4. TABLES
-- =============================================================================

-- -----------------------------------------------------------------------------
-- profiles — one row per authenticated user
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  full_name    text,
  google_email citext,
  is_admin     boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

comment on column public.profiles.google_email is
  'Google account that receives Drive viewer permissions. Populated from the OAuth identity by handle_new_user(), never from user input.';

-- Terms-of-use acceptance. Recorded against a version so updated terms
-- re-prompt rather than silently inheriting an older agreement. The IP and
-- user agent are captured because the evidentiary value of this record — proof
-- that a specific person agreed to specific wording at a specific time — is the
-- whole reason it exists.
alter table public.profiles add column if not exists terms_accepted_at timestamptz;
alter table public.profiles add column if not exists terms_version     text;
alter table public.profiles add column if not exists terms_accepted_ip text;
alter table public.profiles add column if not exists terms_user_agent  text;

-- One Google account per profile. Implied by OAuth (auth.users.email is
-- unique), but the admin override can point google_email somewhere else, and
-- two profiles sharing one Google account would fight over the same Drive
-- permissions.
create unique index if not exists profiles_google_email_unique
  on public.profiles (google_email)
  where google_email is not null;

-- -----------------------------------------------------------------------------
-- terms_acceptances — the permanent, append-only record
--
-- The columns on `profiles` answer "which version are they on now?" and are
-- overwritten on each acceptance. This table answers "what did they agree to,
-- and when?" and is never updated or deleted.
--
-- That distinction is the whole point. If someone accepts v1 in September and
-- v2 in November, and a breach happens in October, the evidence that matters is
-- their acceptance of v1 — the terms actually in force at the time. Overwriting
-- destroys exactly the record you would need.
-- -----------------------------------------------------------------------------
create table if not exists public.terms_acceptances (
  id           uuid primary key default gen_random_uuid(),
  -- No cascade delete: the record must outlive the account. A user who deletes
  -- their profile does not thereby erase what they agreed to.
  user_id      uuid not null,
  -- Denormalised on purpose, so the row still identifies a person after any
  -- profile change.
  email        text,
  google_email citext,
  version      text not null,
  ip_address   text,
  user_agent   text,
  accepted_at  timestamptz not null default now()
);

create index if not exists terms_acceptances_user_idx
  on public.terms_acceptances (user_id, accepted_at desc);
create index if not exists terms_acceptances_version_idx
  on public.terms_acceptances (version);

comment on table public.terms_acceptances is
  'Append-only evidence of terms acceptance. Never UPDATE or DELETE from this table — its value is that it cannot be revised after the fact.';

-- Enforce append-only at the database level, so a stray query in the admin UI
-- or a future migration cannot quietly rewrite history.
create or replace function public.terms_acceptances_are_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'terms_acceptances is append-only: % is not permitted', tg_op;
end $$;

drop trigger if exists terms_acceptances_immutable on public.terms_acceptances;
create trigger terms_acceptances_immutable
  before update or delete on public.terms_acceptances
  for each row execute function public.terms_acceptances_are_immutable();

-- -----------------------------------------------------------------------------
-- products
-- -----------------------------------------------------------------------------
create table if not exists public.products (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  slug                text not null unique,
  description         text,
  type                product_type not null,
  price_ngn           integer not null check (price_ngn >= 0),
  paystack_plan_code  text unique,
  drive_folder_ids    text[] not null default '{}',
  contents            text[] not null default '{}',
  covers_product_ids  uuid[] not null default '{}',
  active              boolean not null default true,
  sort_order          integer not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- Columns added after the first release; harmless on a fresh install.
alter table public.products add column if not exists covers_product_ids uuid[] not null default '{}';

create index if not exists products_active_idx on public.products (active, sort_order);

comment on column public.products.drive_folder_ids is
  'Usually one id: the highest folder this product covers. Drive permissions inherit downward, so a bundle points at the parent folder and a solo at its subfolder.';

comment on column public.products.contents is
  'Curriculum preview for the landing page. Free-form marketing copy — NOT positionally tied to drive_folder_ids.';

comment on column public.products.covers_product_ids is
  'Solo products this bundle supersedes. Drives the "cancel your overlapping plan" warning at checkout; no proration in v1.';

-- -----------------------------------------------------------------------------
-- subscriptions
-- -----------------------------------------------------------------------------
create table if not exists public.subscriptions (
  id                         uuid primary key default gen_random_uuid(),
  user_id                    uuid not null references public.profiles (id) on delete cascade,
  product_id                 uuid not null references public.products (id) on delete restrict,
  paystack_subscription_code text unique,
  paystack_customer_code     text,
  paystack_email_token       text, -- Paystack requires this to disable a subscription
  status                     subscription_status not null default 'active',
  current_period_end         timestamptz,
  past_due_since             timestamptz, -- when a renewal first failed; grace runs from here
  cancelled_at               timestamptz,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now()
);

create index if not exists subscriptions_user_idx   on public.subscriptions (user_id);
create index if not exists subscriptions_status_idx on public.subscriptions (status);

-- One live subscription per product per user. Historical (cancelled/expired)
-- rows are unconstrained so the dashboard can show a history.
--
-- This index also makes the webhook race safe: Paystack fires
-- subscription.create and charge.success within milliseconds and both try to
-- insert; the loser catches 23505 and merges instead.
create unique index if not exists subscriptions_one_live_per_product
  on public.subscriptions (user_id, product_id)
  where status in ('active', 'past_due');

-- -----------------------------------------------------------------------------
-- access_grants — the audit trail of ACTUAL Drive permissions
-- -----------------------------------------------------------------------------
create table if not exists public.access_grants (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles (id) on delete cascade,
  folder_id            text not null,
  google_email         citext not null,
  drive_permission_id  text,
  folder_name          text,
  source               grant_source not null default 'subscription',
  subscription_id      uuid references public.subscriptions (id) on delete set null,
  note                 text,
  granted_at           timestamptz not null default now(),
  revoked_at           timestamptz
);

alter table public.access_grants add column if not exists folder_name text;

comment on column public.access_grants.folder_name is
  'Drive folder name captured at grant time, so links can be labelled without a per-render API call.';

create index if not exists access_grants_user_idx   on public.access_grants (user_id);
create index if not exists access_grants_active_idx on public.access_grants (folder_id) where revoked_at is null;

-- Never double-grant: one live grant per (user, folder). Revoked rows are kept
-- for the audit trail and excluded.
create unique index if not exists access_grants_unique_live
  on public.access_grants (user_id, folder_id)
  where revoked_at is null;

-- -----------------------------------------------------------------------------
-- webhook_events — raw Paystack payloads, and the idempotency ledger
-- -----------------------------------------------------------------------------
create table if not exists public.webhook_events (
  id            uuid primary key default gen_random_uuid(),
  event_key     text not null unique,   -- derived dedupe key; see paystackEventKey()
  event_type    text not null,
  payload       jsonb not null,
  processed_at  timestamptz,
  error         text,
  received_at   timestamptz not null default now()
);

-- Durable processing state. Receipt and processing are deliberately separate:
-- the webhook can acknowledge Paystack immediately while a worker retries
-- transient database, Drive, or email failures safely.
alter table public.webhook_events add column if not exists attempt_count       integer not null default 0;
alter table public.webhook_events add column if not exists last_attempt_at     timestamptz;
alter table public.webhook_events add column if not exists next_attempt_at     timestamptz;
alter table public.webhook_events add column if not exists processing_started_at timestamptz;

create index if not exists webhook_events_type_idx on public.webhook_events (event_type, received_at desc);
create index if not exists webhook_events_pending_idx
  on public.webhook_events (coalesce(next_attempt_at, received_at), received_at)
  where processed_at is null and attempt_count < 12;

-- -----------------------------------------------------------------------------
-- checkout_attempts — prevents two payment sessions for the same product
-- -----------------------------------------------------------------------------
create table if not exists public.checkout_attempts (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete cascade,
  product_id        uuid not null references public.products (id) on delete restrict,
  reference         text not null unique,
  amount_kobo       integer not null check (amount_kobo > 0),
  plan_code         text not null,
  authorization_url text,
  status            text not null default 'pending'
                    check (status in ('pending', 'completed', 'failed', 'expired')),
  expires_at        timestamptz not null,
  completed_at      timestamptz,
  payment_confirmed_at timestamptz,
  access_ready_at   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

alter table public.checkout_attempts add column if not exists payment_confirmed_at timestamptz;
alter table public.checkout_attempts add column if not exists access_ready_at timestamptz;

create unique index if not exists checkout_attempts_one_pending
  on public.checkout_attempts (user_id, product_id)
  where status = 'pending';

create index if not exists checkout_attempts_product_idx
  on public.checkout_attempts (product_id);

-- -----------------------------------------------------------------------------
-- sync_logs — every Drive permission change, surfaced in the admin UI
-- -----------------------------------------------------------------------------
create table if not exists public.sync_logs (
  id           uuid primary key default gen_random_uuid(),
  run_id       uuid,          -- groups all rows from one reconcile run
  trigger      text not null, -- 'webhook' | 'cron' | 'admin' | 'profile_update' | 'checkout'
  action       text not null, -- 'grant' | 'revoke' | 'noop' | 'verify' | 'error'
  user_id      uuid references public.profiles (id) on delete set null,
  folder_id    text,
  google_email text,
  ok           boolean not null default true,
  detail       text,
  created_at   timestamptz not null default now()
);

create index if not exists sync_logs_created_idx on public.sync_logs (created_at desc);
create index if not exists sync_logs_run_idx     on public.sync_logs (run_id);


-- =============================================================================
-- 5. FUNCTIONS
-- =============================================================================

-- -----------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- -----------------------------------------------------------------------------
-- Is the caller an admin? SECURITY DEFINER so RLS policies can call it without
-- recursing into the profiles policy.
-- -----------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- -----------------------------------------------------------------------------
-- Stop a signed-in user from making themselves an admin.
--
-- Only requests that carry an end-user identity are policed. `auth.uid()` is
-- null for server-side callers — the service-role key, the SQL editor,
-- SECURITY DEFINER functions — and those are already constrained by RLS. An
-- earlier version omitted that check and so failed closed for every caller,
-- making it impossible to create the first admin at all.
-- -----------------------------------------------------------------------------
create or replace function public.protect_is_admin()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.is_admin is distinct from old.is_admin then
    if auth.uid() is not null and not public.is_admin() then
      raise exception 'is_admin may only be changed by an admin';
    end if;
  end if;
  return new;
end $$;

-- -----------------------------------------------------------------------------
-- Create the profile row on first sign-in.
--
-- Sign-in is Google OAuth only, so google_email comes from the provider's
-- claims rather than from user input — it cannot be a typo or someone else's
-- address. Supabase puts those claims in raw_user_meta_data.
--
-- Auto-promotion via the 'admin_email' config key is a convenience only; the
-- dependable way to create an admin is the explicit update at the bottom of
-- this file.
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
    coalesce(nullif(meta ->> 'full_name', ''), nullif(meta ->> 'name', '')),
    resolved_email::citext,
    admin_email is not null and lower(new.email) = lower(admin_email)
  )
  on conflict (id) do nothing;

  return new;
end $$;

-- -----------------------------------------------------------------------------
-- Normalise the two array columns on products.
--
-- Postgres cannot foreign-key an array element, so covers_product_ids has none
-- of the guarantees a join table would. Normalising on write gets most of the
-- way there.
-- -----------------------------------------------------------------------------
create or replace function public.normalize_product_arrays()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- Folder ids: drop blanks and duplicates. A duplicate is a copy-paste slip;
  -- left in, it makes the sync engine attempt the same grant twice. Order is
  -- not preserved and no longer matters — folder links are labelled from the
  -- folder's real Drive name.
  new.drive_folder_ids := coalesce(
    (
      select array_agg(distinct btrim(f))
        from unnest(new.drive_folder_ids) f
       where f is not null and btrim(f) <> ''
    ),
    '{}'
  );

  -- Coverage: only a bundle may declare it, and only over real solo products.
  -- The join silently drops ids that no longer exist, non-solo products, and
  -- self-references. Checkout only reads this to decide whether to warn, so
  -- discarding nonsense beats blocking a save.
  if new.type = 'solo' then
    new.covers_product_ids := '{}';
  else
    new.covers_product_ids := coalesce(
      (
        select array_agg(distinct p.id)
          from unnest(new.covers_product_ids) c
          join public.products p on p.id = c
         where p.type = 'solo' and p.id <> new.id
      ),
      '{}'
    );
  end if;

  -- `contents` is left alone: it is display copy, and its order is the order it
  -- appears in on the pricing card.

  return new;
end $$;

-- -----------------------------------------------------------------------------
-- Deleting a product must not strand its id in another product's coverage list.
-- -----------------------------------------------------------------------------
create or replace function public.strip_deleted_product_from_covers()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  update public.products
     set covers_product_ids = array_remove(covers_product_ids, old.id)
   where old.id = any (covers_product_ids);
  return old;
end $$;

-- -----------------------------------------------------------------------------
-- Expire subscriptions whose entitlement has fully elapsed. The reconcile run
-- then revokes their Drive access on the same pass.
--
-- These rules MUST stay in step with isEntitled() in src/lib/access/sync.ts.
-- If this function is more aggressive it revokes access the app still considers
-- valid.
--
--   active    -> expire 1 day past period end (slack for a late renewal webhook)
--   past_due  -> expire 3 days after the failure itself, not the period end
--   cancelled -> expire at period end; they paid for that period
-- -----------------------------------------------------------------------------
create or replace function public.expire_lapsed_subscriptions()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  with expired as (
    update public.subscriptions
       set status = 'expired'
     where status in ('active', 'past_due', 'cancelled')
       and case status
             when 'active' then
               current_period_end is not null
               and current_period_end < now() - interval '1 day'
             when 'past_due' then
               -- Grace runs from the failed charge. Fall back to the period end
               -- for rows that predate past_due_since being recorded.
               coalesce(past_due_since, current_period_end) is not null
               and coalesce(past_due_since, current_period_end) < now() - interval '3 days'
             when 'cancelled' then
               current_period_end is not null
               and current_period_end < now()
             else false
           end
    returning 1
  )
  select count(*) into n from expired;
  return n;
end $$;

-- -----------------------------------------------------------------------------
-- Atomically claim queued Paystack events for processing.
--
-- SKIP LOCKED lets a webhook's after-response worker and the cron worker run at
-- the same time without processing the same row. A stale claim is recoverable
-- after ten minutes, which covers a function terminated mid-event.
-- -----------------------------------------------------------------------------
create or replace function public.claim_webhook_events(p_limit integer default 10)
returns setof public.webhook_events
language sql
security definer
set search_path = public
as $$
  with candidates as (
    select id
      from public.webhook_events
     where processed_at is null
       and attempt_count < 12
       and coalesce(next_attempt_at, received_at) <= now()
       and (
         processing_started_at is null
         or processing_started_at < now() - interval '10 minutes'
       )
     order by received_at
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 10), 50))
  )
  update public.webhook_events event
     set processing_started_at = now(),
         last_attempt_at = now(),
         attempt_count = event.attempt_count + 1
    from candidates
   where event.id = candidates.id
  returning event.*;
$$;

revoke all on function public.claim_webhook_events(integer) from public, anon, authenticated;
grant execute on function public.claim_webhook_events(integer) to service_role;

-- -----------------------------------------------------------------------------
-- Nightly reconciliation trigger.
--
-- pg_cron fires pg_net at the Next.js route, which holds the single
-- implementation of the Drive sync logic. The route authenticates the call with
-- a bearer token.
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
    raise warning 'trigger_access_reconcile: site_url / cron_secret not set in private.app_config; skipping';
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

-- Process the durable webhook inbox every minute. Immediate processing also
-- runs after the webhook response, so this is the recovery path rather than
-- the normal latency path.
create or replace function public.trigger_webhook_processing()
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
    raise warning 'trigger_webhook_processing: site_url / cron_secret not set in private.app_config; skipping';
    return;
  end if;

  perform net.http_post(
    url     := site_url || '/api/cron/process-webhooks',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer ' || cron_secret
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
end $$;


-- =============================================================================
-- 6. TRIGGERS
-- =============================================================================
drop trigger if exists profiles_touch      on public.profiles;
drop trigger if exists products_touch      on public.products;
drop trigger if exists subscriptions_touch on public.subscriptions;
drop trigger if exists checkout_attempts_touch on public.checkout_attempts;

create trigger profiles_touch      before update on public.profiles      for each row execute function public.touch_updated_at();
create trigger products_touch      before update on public.products      for each row execute function public.touch_updated_at();
create trigger subscriptions_touch before update on public.subscriptions for each row execute function public.touch_updated_at();
create trigger checkout_attempts_touch before update on public.checkout_attempts for each row execute function public.touch_updated_at();

drop trigger if exists profiles_protect_is_admin on public.profiles;
create trigger profiles_protect_is_admin
  before update on public.profiles
  for each row execute function public.protect_is_admin();

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists products_normalize_arrays on public.products;
create trigger products_normalize_arrays
  before insert or update on public.products
  for each row execute function public.normalize_product_arrays();

drop trigger if exists products_strip_covers on public.products;
create trigger products_strip_covers
  after delete on public.products
  for each row execute function public.strip_deleted_product_from_covers();


-- =============================================================================
-- 7. ROW LEVEL SECURITY
--
-- The service-role key bypasses RLS entirely, and every write that touches
-- Drive state goes through it from server code. These policies govern what the
-- browser (anon / authenticated) may see.
-- =============================================================================
alter table public.profiles           enable row level security;
alter table public.terms_acceptances  enable row level security;
alter table public.products       enable row level security;
alter table public.subscriptions  enable row level security;
alter table public.access_grants  enable row level security;
alter table public.webhook_events enable row level security;
alter table public.sync_logs      enable row level security;
alter table public.checkout_attempts enable row level security;

-- profiles: own row, or any row if admin
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select using (id = auth.uid() or public.is_admin());

-- Profile changes cross a trust boundary and go through server-side routes.
drop policy if exists profiles_update_own on public.profiles;
-- No direct profile writes. google_email and terms evidence are trust-boundary
-- fields and may only be changed by the server-side service role.

-- terms_acceptances: a user may see their own record, admins see all. Inserts
-- happen server-side with the service-role key; there is deliberately no write
-- policy, and the immutability trigger blocks updates and deletes outright.
drop policy if exists terms_acceptances_select_own on public.terms_acceptances;
create policy terms_acceptances_select_own on public.terms_acceptances
  for select using (user_id = auth.uid() or public.is_admin());

-- products: active ones are public (landing page pricing); admins see all
drop policy if exists products_select_public on public.products;
create policy products_select_public on public.products
  for select using (active or public.is_admin());

drop policy if exists products_admin_write on public.products;
create policy products_admin_write on public.products
  for all using (public.is_admin()) with check (public.is_admin());

-- subscriptions: own rows, or all if admin. Writes are server-side only.
drop policy if exists subscriptions_select_own on public.subscriptions;
create policy subscriptions_select_own on public.subscriptions
  for select using (user_id = auth.uid() or public.is_admin());

-- access_grants: own rows, or all if admin
drop policy if exists access_grants_select_own on public.access_grants;
create policy access_grants_select_own on public.access_grants
  for select using (user_id = auth.uid() or public.is_admin());

-- webhook_events + sync_logs: admin read only
drop policy if exists webhook_events_admin on public.webhook_events;
create policy webhook_events_admin on public.webhook_events
  for select using (public.is_admin());

drop policy if exists sync_logs_admin on public.sync_logs;
create policy sync_logs_admin on public.sync_logs
  for select using (public.is_admin());

-- Students may observe only their own checkout progress. All writes remain
-- service-role-only, and anonymous clients have no table privileges.
drop policy if exists checkout_attempts_deny_browser on public.checkout_attempts;
drop policy if exists checkout_attempts_select_own on public.checkout_attempts;
create policy checkout_attempts_select_own on public.checkout_attempts
  for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.checkout_attempts from anon, authenticated;
grant select on table public.checkout_attempts to authenticated;
grant all on table public.checkout_attempts to service_role;

-- Realtime does not include new tables automatically. Publish this one so the
-- dashboard can move from payment confirmation to access-ready without a
-- manual refresh; RLS is enforced for every subscriber.
do $$
begin
  if not exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'checkout_attempts'
  ) then
    execute 'alter publication supabase_realtime add table public.checkout_attempts';
  end if;
end $$;

-- Trigger-only and maintenance functions are not public RPC endpoints.
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.expire_lapsed_subscriptions() from public, anon, authenticated;
revoke all on function public.trigger_access_reconcile() from public, anon, authenticated;
revoke all on function public.trigger_webhook_processing() from public, anon, authenticated;
grant execute on function public.expire_lapsed_subscriptions() to service_role;

-- Pin search paths on trigger functions flagged by the database advisor.
alter function public.touch_updated_at() set search_path = public;
alter function public.terms_acceptances_are_immutable() set search_path = public;


-- =============================================================================
-- 8. SCHEDULED JOBS
--
-- Wrapped so a project without pg_cron enabled still installs the rest of the
-- schema cleanly.
-- =============================================================================
do $$
begin
  if exists (select 1 from cron.job where jobname = 'expire-lapsed-subscriptions') then
    perform cron.unschedule('expire-lapsed-subscriptions');
  end if;

  -- 01:45 UTC — runs first so the desired state is correct before reconciling.
  perform cron.schedule(
    'expire-lapsed-subscriptions',
    '45 1 * * *',
    $cron$select public.expire_lapsed_subscriptions();$cron$
  );

  if exists (select 1 from cron.job where jobname = 'daily-access-reconcile') then
    perform cron.unschedule('daily-access-reconcile');
  end if;

  -- 02:00 UTC (03:00 WAT).
  perform cron.schedule(
    'daily-access-reconcile',
    '0 2 * * *',
    $cron$select public.trigger_access_reconcile();$cron$
  );

  if exists (select 1 from cron.job where jobname = 'process-paystack-webhooks') then
    perform cron.unschedule('process-paystack-webhooks');
  end if;

  perform cron.schedule(
    'process-paystack-webhooks',
    '* * * * *',
    $cron$select public.trigger_webhook_processing();$cron$
  );
exception when others then
  raise warning 'Could not schedule cron jobs (%). Enable pg_cron and pg_net under Database -> Extensions, then re-run this file.', sqlerrm;
end $$;


-- =============================================================================
-- 9. WHAT TO DO NEXT
--
-- a) MAKE YOURSELF AN ADMIN.
--    Sign in to the app with Google first so your profile row exists, then:
--
--      update public.profiles set is_admin = true
--       where id = (select id from auth.users where email = 'you@gmail.com');
--
-- b) AT DEPLOY TIME, point the cron job at your live app. Skip this while
--    developing — pg_cron runs inside Supabase and cannot reach localhost, so
--    until it is set the scheduled jobs log a warning and do nothing.
--
--      insert into private.app_config (key, value) values
--        ('site_url',    'https://your-app.vercel.app'),
--        ('cron_secret', '<same value as the CRON_SECRET env var>')
--      on conflict (key) do update
--        set value = excluded.value, updated_at = now();
--
-- c) OPTIONAL: auto-promote a specific address on first sign-in. Less reliable
--    than (a) — it only fires for accounts created after this is set.
--
--      insert into private.app_config (key, value) values ('admin_email', 'you@gmail.com')
--      on conflict (key) do update set value = excluded.value, updated_at = now();
--
-- Useful checks:
--   select jobname, schedule, active from cron.job;
--   select key, updated_at from private.app_config;
--   select created_at, trigger, action, ok, detail
--     from public.sync_logs order by created_at desc limit 20;
-- =============================================================================


-- =============================================================================
-- 10. PRODUCT INSIGHTS, RECEIPTS, AND SCALABLE SUBSCRIBER SEARCH
-- =============================================================================
-- Product insights, printable payment receipts, and scalable subscriber search.
--
-- Browser analytics is accepted only through the application route. Receipt
-- writes come only from the signed Paystack webhook worker. Both tables keep
-- RLS enabled even though the service role performs every write.

create extension if not exists pg_trgm with schema extensions;

-- Keep a queryable copy of the authentication email on the profile. The
-- source of truth remains auth.users; this copy lets the admin subscriber
-- screen search and paginate without loading the entire Auth user directory.
alter table public.profiles add column if not exists login_email public.citext;

update public.profiles p
   set login_email = u.email::public.citext
  from auth.users u
 where u.id = p.id
   and p.login_email is distinct from u.email::public.citext;

create unique index if not exists profiles_login_email_unique
  on public.profiles (login_email)
  where login_email is not null;

create index if not exists profiles_full_name_trgm_idx
  on public.profiles using gin (full_name extensions.gin_trgm_ops);
create index if not exists profiles_login_email_trgm_idx
  on public.profiles using gin ((login_email::text) extensions.gin_trgm_ops);
create index if not exists profiles_google_email_trgm_idx
  on public.profiles using gin ((google_email::text) extensions.gin_trgm_ops);

comment on column public.profiles.login_email is
  'Searchable mirror of auth.users.email. Updated only from a verified Supabase Auth user.';

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  admin_email    text  := private.config('admin_email');
  meta           jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  resolved_email text;
begin
  resolved_email := coalesce(nullif(meta ->> 'email', ''), new.email);

  insert into public.profiles (id, full_name, login_email, google_email, is_admin)
  values (
    new.id,
    coalesce(nullif(meta ->> 'full_name', ''), nullif(meta ->> 'name', '')),
    new.email::public.citext,
    resolved_email::public.citext,
    admin_email is not null and lower(new.email) = lower(admin_email)
  )
  on conflict (id) do update
    set login_email = excluded.login_email,
        full_name = coalesce(public.profiles.full_name, excluded.full_name);

  return new;
end $$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- One immutable record per successful Paystack transaction. This is a
-- merchant-issued payment receipt, not a tax invoice.
create table if not exists public.payment_receipts (
  id                       uuid primary key default gen_random_uuid(),
  user_id                  uuid not null references public.profiles (id) on delete cascade,
  product_id               uuid not null references public.products (id) on delete restrict,
  subscription_id          uuid references public.subscriptions (id) on delete set null,
  paystack_reference       text not null unique,
  paystack_transaction_id  text,
  paystack_receipt_number  text,
  amount_kobo              integer not null check (amount_kobo > 0),
  currency                 text not null default 'NGN' check (char_length(currency) = 3),
  channel                  text,
  paid_at                  timestamptz not null,
  service_period_start     timestamptz,
  service_period_end       timestamptz,
  created_at               timestamptz not null default now(),
  check (service_period_end is null or service_period_start is null or service_period_end >= service_period_start)
);

create index if not exists payment_receipts_user_paid_idx
  on public.payment_receipts (user_id, paid_at desc);
create index if not exists payment_receipts_product_idx
  on public.payment_receipts (product_id);
create index if not exists payment_receipts_subscription_idx
  on public.payment_receipts (subscription_id)
  where subscription_id is not null;

alter table public.payment_receipts enable row level security;

drop policy if exists payment_receipts_select_own on public.payment_receipts;
create policy payment_receipts_select_own on public.payment_receipts
  for select to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));

revoke all on table public.payment_receipts from anon, authenticated;
grant select on table public.payment_receipts to authenticated;
grant all on table public.payment_receipts to service_role;

-- Recover receipts from already-processed successful webhook payloads where
-- signed checkout metadata or an existing subscription identifies the owner.
with successful_events as (
  select payload -> 'data' as data
    from public.webhook_events
   where processed_at is not null
     and event_type in ('charge.success', 'invoice.update')
     and (
       payload -> 'data' ->> 'status' = 'success'
       or payload -> 'data' ->> 'paid_at' is not null
     )
), normalized as (
  select
    coalesce(data ->> 'reference', data -> 'transaction' ->> 'reference') as reference,
    coalesce(data ->> 'subscription_code', data -> 'subscription' ->> 'subscription_code') as subscription_code,
    coalesce(data ->> 'id', data -> 'transaction' ->> 'id') as transaction_id,
    data ->> 'receipt_number' as receipt_number,
    data -> 'metadata' ->> 'user_id' as metadata_user_id,
    data -> 'metadata' ->> 'product_id' as metadata_product_id,
    coalesce(data ->> 'amount', data -> 'transaction' ->> 'amount') as amount_text,
    upper(coalesce(data ->> 'currency', data -> 'transaction' ->> 'currency', 'NGN')) as currency,
    coalesce(data ->> 'channel', data -> 'authorization' ->> 'channel') as channel,
    coalesce(data ->> 'paid_at', data ->> 'paidAt', data ->> 'created_at') as paid_at_text,
    data ->> 'period_start' as period_start_text,
    data ->> 'period_end' as period_end_text
  from successful_events
), attributable as (
  select distinct on (n.reference)
    n.*,
    coalesce(s.id, metadata_sub.id) as subscription_id,
    coalesce(s.user_id, metadata_user.id) as user_id,
    coalesce(s.product_id, metadata_product.id) as product_id,
    coalesce(s.current_period_end, metadata_sub.current_period_end) as current_period_end
  from normalized n
  left join public.subscriptions s
    on s.paystack_subscription_code = n.subscription_code
  left join public.profiles metadata_user
    on metadata_user.id::text = n.metadata_user_id
  left join public.products metadata_product
    on metadata_product.id::text = n.metadata_product_id
  left join public.subscriptions metadata_sub
    on metadata_sub.user_id = metadata_user.id
   and metadata_sub.product_id = metadata_product.id
  where n.reference is not null
    and n.amount_text ~ '^[0-9]+$'
    and n.amount_text::bigint between 1 and 2147483647
    and n.paid_at_text is not null
    and coalesce(s.user_id, metadata_user.id) is not null
    and coalesce(s.product_id, metadata_product.id) is not null
  order by n.reference, metadata_sub.created_at desc nulls last, n.paid_at_text desc
)
insert into public.payment_receipts (
  user_id,
  product_id,
  subscription_id,
  paystack_reference,
  paystack_transaction_id,
  paystack_receipt_number,
  amount_kobo,
  currency,
  channel,
  paid_at,
  service_period_start,
  service_period_end
)
select
  user_id,
  product_id,
  subscription_id,
  reference,
  transaction_id,
  receipt_number,
  amount_text::integer,
  currency,
  channel,
  paid_at_text::timestamptz,
  coalesce(period_start_text::timestamptz, paid_at_text::timestamptz),
  coalesce(period_end_text::timestamptz, current_period_end)
from attributable
on conflict (paystack_reference) do nothing;

-- First-party, privacy-minimal funnel telemetry. No IP address, user agent,
-- marketing identifier, or payment details are stored here.
create table if not exists public.analytics_events (
  id               uuid primary key default gen_random_uuid(),
  event_name       text not null check (event_name in (
                     'pricing_viewed',
                     'sign_in_started',
                     'checkout_started',
                     'payment_completed',
                     'drive_access_granted'
                   )),
  user_id          uuid references public.profiles (id) on delete set null,
  anonymous_id     uuid,
  product_id       uuid references public.products (id) on delete set null,
  path             text,
  properties       jsonb not null default '{}'::jsonb check (jsonb_typeof(properties) = 'object'),
  idempotency_key  text unique,
  occurred_at      timestamptz not null default now(),
  check (user_id is not null or anonymous_id is not null)
);

create index if not exists analytics_events_funnel_time_idx
  on public.analytics_events (event_name, occurred_at desc);
create index if not exists analytics_events_user_time_idx
  on public.analytics_events (user_id, occurred_at desc)
  where user_id is not null;
create index if not exists analytics_events_anonymous_time_idx
  on public.analytics_events (anonymous_id, occurred_at desc)
  where anonymous_id is not null;
create index if not exists analytics_events_product_idx
  on public.analytics_events (product_id)
  where product_id is not null;

alter table public.analytics_events enable row level security;
drop policy if exists analytics_events_deny_browser on public.analytics_events;
create policy analytics_events_deny_browser on public.analytics_events
  for all to anon, authenticated
  using (false)
  with check (false);

revoke all on table public.analytics_events from anon, authenticated;
grant all on table public.analytics_events to service_role;

create or replace function public.analytics_funnel_summary(p_days integer)
returns table (event_name text, actor_count bigint, event_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    ae.event_name,
    count(distinct coalesce(ae.user_id::text, ae.anonymous_id::text)) as actor_count,
    count(*) as event_count
  from public.analytics_events ae
  where ae.occurred_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  group by ae.event_name
$$;

revoke all on function public.analytics_funnel_summary(integer)
  from public, anon, authenticated;
grant execute on function public.analytics_funnel_summary(integer)
  to service_role;

-- Receipt display data must survive product deactivation and catalogue edits.
alter table public.payment_receipts add column if not exists product_name text;
update public.payment_receipts receipt
   set product_name = product.name
  from public.products product
 where product.id = receipt.product_id
   and receipt.product_name is null;
alter table public.payment_receipts alter column product_name set not null;
comment on column public.payment_receipts.product_name is
  'Product name captured at payment time so historical receipts do not depend on the current catalogue.';
