-- =============================================================================
-- MB Crash Course — core schema
-- =============================================================================

create extension if not exists "pgcrypto";
create extension if not exists "citext";

-- -----------------------------------------------------------------------------
-- enums
-- -----------------------------------------------------------------------------
do $$ begin
  create type product_type as enum ('bundle', 'solo');
exception when duplicate_object then null; end $$;

do $$ begin
  create type subscription_status as enum ('active', 'past_due', 'cancelled', 'expired');
exception when duplicate_object then null; end $$;

do $$ begin
  create type grant_source as enum ('subscription', 'admin');
exception when duplicate_object then null; end $$;

-- -----------------------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  full_name    text,
  -- The Google account that receives Drive access. May differ from the login email.
  google_email citext,
  is_admin     boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

comment on column public.profiles.google_email is
  'Google account email that receives Drive viewer permissions. Changing it triggers a permission re-sync.';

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
  -- Display-only curriculum preview on the landing page (folder/topic names).
  contents            text[] not null default '{}',
  active              boolean not null default true,
  sort_order          integer not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists products_active_idx on public.products (active, sort_order);

-- -----------------------------------------------------------------------------
-- subscriptions
-- -----------------------------------------------------------------------------
create table if not exists public.subscriptions (
  id                         uuid primary key default gen_random_uuid(),
  user_id                    uuid not null references public.profiles (id) on delete cascade,
  product_id                 uuid not null references public.products (id) on delete restrict,
  paystack_subscription_code text unique,
  paystack_customer_code     text,
  paystack_email_token       text, -- required by Paystack to disable a subscription
  status                     subscription_status not null default 'active',
  current_period_end         timestamptz,
  -- Set when a renewal fails; access survives until this + grace period.
  past_due_since             timestamptz,
  cancelled_at               timestamptz,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now()
);

create index if not exists subscriptions_user_idx   on public.subscriptions (user_id);
create index if not exists subscriptions_status_idx on public.subscriptions (status);

-- A user may only hold one live subscription per product at a time. Historical
-- (cancelled/expired) rows are unconstrained so the dashboard can show history.
create unique index if not exists subscriptions_one_live_per_product
  on public.subscriptions (user_id, product_id)
  where status in ('active', 'past_due');

-- -----------------------------------------------------------------------------
-- access_grants — audit trail of ACTUAL Drive permissions
-- -----------------------------------------------------------------------------
create table if not exists public.access_grants (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references public.profiles (id) on delete cascade,
  folder_id            text not null,
  google_email         citext not null,
  drive_permission_id  text,
  source               grant_source not null default 'subscription',
  -- Null for admin comp grants that never expire on their own.
  subscription_id      uuid references public.subscriptions (id) on delete set null,
  note                 text,
  granted_at           timestamptz not null default now(),
  revoked_at           timestamptz
);

create index if not exists access_grants_user_idx   on public.access_grants (user_id);
create index if not exists access_grants_active_idx on public.access_grants (folder_id) where revoked_at is null;

-- Never double-grant: one live grant per (user, folder). Revoked rows are kept
-- for the audit trail and excluded from the constraint.
create unique index if not exists access_grants_unique_live
  on public.access_grants (user_id, folder_id)
  where revoked_at is null;

-- -----------------------------------------------------------------------------
-- webhook_events — raw Paystack payloads, also the idempotency ledger
-- -----------------------------------------------------------------------------
create table if not exists public.webhook_events (
  id            uuid primary key default gen_random_uuid(),
  -- Stable dedupe key derived from the payload (see paystackEventKey()).
  event_key     text not null unique,
  event_type    text not null,
  payload       jsonb not null,
  processed_at  timestamptz,
  error         text,
  received_at   timestamptz not null default now()
);

create index if not exists webhook_events_type_idx on public.webhook_events (event_type, received_at desc);

-- -----------------------------------------------------------------------------
-- sync_logs — reconciliation + grant/revoke outcomes surfaced in the admin UI
-- -----------------------------------------------------------------------------
create table if not exists public.sync_logs (
  id          uuid primary key default gen_random_uuid(),
  run_id      uuid,                       -- groups all rows from one reconcile run
  trigger     text not null,              -- 'webhook' | 'cron' | 'admin' | 'profile_update'
  action      text not null,              -- 'grant' | 'revoke' | 'noop' | 'verify' | 'error'
  user_id     uuid references public.profiles (id) on delete set null,
  folder_id   text,
  google_email text,
  ok          boolean not null default true,
  detail      text,
  created_at  timestamptz not null default now()
);

create index if not exists sync_logs_created_idx on public.sync_logs (created_at desc);
create index if not exists sync_logs_run_idx     on public.sync_logs (run_id);

-- -----------------------------------------------------------------------------
-- updated_at triggers
-- -----------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists profiles_touch      on public.profiles;
drop trigger if exists products_touch      on public.products;
drop trigger if exists subscriptions_touch on public.subscriptions;

create trigger profiles_touch      before update on public.profiles      for each row execute function public.touch_updated_at();
create trigger products_touch      before update on public.products      for each row execute function public.touch_updated_at();
create trigger subscriptions_touch before update on public.subscriptions for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- new-user hook: create a profile row, promote the configured admin
--
-- Superseded by 0004 (reads the Google OAuth claims) and 0005 (reads
-- private.app_config instead of a database setting — `alter database ... set`
-- is rejected on Supabase).
--
-- Auto-promotion is a convenience. The dependable way to make an admin:
--
--   update public.profiles set is_admin = true
--    where id = (select id from auth.users where email = 'you@yourdomain.com');
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  admin_email text := current_setting('app.admin_email', true);
begin
  insert into public.profiles (id, full_name, google_email, is_admin)
  values (
    new.id,
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'google_email', '')::citext,
    admin_email is not null and lower(new.email) = lower(admin_email)
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- helper: is the caller an admin? (SECURITY DEFINER avoids RLS recursion)
-- -----------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- =============================================================================
-- Row Level Security
--
-- The service-role key bypasses RLS entirely; every write that touches Drive
-- state goes through it from server code. These policies govern what the
-- browser (anon/authenticated) may see.
-- =============================================================================
alter table public.profiles       enable row level security;
alter table public.products       enable row level security;
alter table public.subscriptions  enable row level security;
alter table public.access_grants  enable row level security;
alter table public.webhook_events enable row level security;
alter table public.sync_logs      enable row level security;

-- profiles: own row, or any row if admin
drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select using (id = auth.uid() or public.is_admin());

-- Users may edit their own name/google_email. is_admin is protected by a
-- separate trigger below so a user cannot escalate themselves.
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- NOTE: superseded by 0006. As written below this fails closed for server-side
-- callers (auth.uid() is null), which made it impossible to create the first
-- admin at all.
create or replace function public.protect_is_admin()
returns trigger language plpgsql as $$
begin
  if new.is_admin is distinct from old.is_admin and not public.is_admin() then
    raise exception 'is_admin may only be changed by an admin';
  end if;
  return new;
end $$;

drop trigger if exists profiles_protect_is_admin on public.profiles;
create trigger profiles_protect_is_admin
  before update on public.profiles
  for each row execute function public.protect_is_admin();

-- products: active products are public (landing page pricing); admins see all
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
