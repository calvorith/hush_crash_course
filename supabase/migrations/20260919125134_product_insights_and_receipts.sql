-- Product insights, printable payment receipts, and scalable subscriber search.
-- Remote migration version: 20260919125134.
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
