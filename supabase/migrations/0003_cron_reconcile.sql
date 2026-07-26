-- =============================================================================
-- Daily reconciliation job.
--
-- pg_cron fires pg_net at the Next.js reconcile route, which holds the single
-- implementation of the Drive sync logic. The route authenticates the call with
-- a bearer token (CRON_SECRET).
--
-- NOTE: the `current_setting()` calls below are superseded by migration 0005,
-- which moves this config into `private.app_config`. `alter database ... set`
-- is rejected on Supabase ("permission denied to set parameter"), because the
-- SQL editor is not the database owner. Run 0005 and configure it there.
--
-- This file is kept as-is so the migration history stays honest; 0005 replaces
-- the function body.
-- =============================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.trigger_access_reconcile()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  site_url    text := current_setting('app.site_url', true);
  cron_secret text := current_setting('app.cron_secret', true);
begin
  if site_url is null or cron_secret is null then
    raise warning 'trigger_access_reconcile: app.site_url / app.cron_secret not configured; skipping';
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

-- Run daily at 02:00 UTC (03:00 WAT).
select cron.unschedule('daily-access-reconcile')
where exists (select 1 from cron.job where jobname = 'daily-access-reconcile');

select cron.schedule(
  'daily-access-reconcile',
  '0 2 * * *',
  $$select public.trigger_access_reconcile();$$
);

-- -----------------------------------------------------------------------------
-- Housekeeping: expire subscriptions whose entitlement has fully elapsed.
-- The reconcile run then revokes their Drive access on the same pass.
--
-- These rules MUST stay in step with isEntitled() in src/lib/access/sync.ts —
-- if this function is more aggressive, it revokes access the app still
-- considers valid.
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

select cron.unschedule('expire-lapsed-subscriptions')
where exists (select 1 from cron.job where jobname = 'expire-lapsed-subscriptions');

-- Runs 15 minutes before the reconcile pass so the desired state is already correct.
select cron.schedule(
  'expire-lapsed-subscriptions',
  '45 1 * * *',
  $$select public.expire_lapsed_subscriptions();$$
);
