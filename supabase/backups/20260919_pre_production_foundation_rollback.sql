-- Hush Crash Course
-- Roll back: 20260919120854_production_foundation.sql and
--            20260919121148_post_foundation_advisor_fixes.sql and
--            20260919122852_live_checkout_progress.sql
-- Live pre-migration schema snapshot captured from project fedccvqiqqmxbynnokqb
-- on 2026-09-19 before the production-foundation migration was applied.
--
-- This reverses only the objects and permissions introduced or changed by that
-- migration. Existing profiles, products, subscriptions, access grants,
-- webhook payloads, terms acceptances, and sync logs are preserved.
--
-- WARNING: checkout_attempts did not exist before the migration. Rolling back
-- drops it and any checkout-attempt rows created after deployment.

begin;

-- Leave the two pre-existing nightly jobs in place and remove only the newly
-- introduced webhook worker job.
do $$
begin
  if exists (
    select 1 from cron.job where jobname = 'process-paystack-webhooks'
  ) then
    perform cron.unschedule('process-paystack-webhooks');
  end if;
end $$;

drop function if exists public.trigger_webhook_processing();
drop function if exists public.claim_webhook_events(integer);

drop table if exists public.checkout_attempts;

drop index if exists public.webhook_events_pending_idx;
alter table public.webhook_events
  drop column if exists processing_started_at,
  drop column if exists next_attempt_at,
  drop column if exists last_attempt_at,
  drop column if exists attempt_count;

-- Restore the exact profile update policy present in the live snapshot.
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update
  using (id = auth.uid())
  with check (id = auth.uid());

-- Restore the pre-migration function execution grants.
grant execute on function public.handle_new_user()
  to public, anon, authenticated, service_role;
grant execute on function public.expire_lapsed_subscriptions()
  to public, anon, authenticated, service_role;
grant execute on function public.trigger_access_reconcile()
  to public, anon, authenticated, service_role;

-- These functions had no pinned search_path in the captured live state.
alter function public.touch_updated_at() reset search_path;
alter function public.terms_acceptances_are_immutable() reset search_path;

commit;

-- Verification: this should return zero rows after a successful rollback.
select column_name
from information_schema.columns
where table_schema = 'public'
  and table_name = 'webhook_events'
  and column_name in (
    'attempt_count',
    'last_attempt_at',
    'next_attempt_at',
    'processing_started_at'
  );

-- Expected after rollback:
--   checkout_attempts_exists = false
--   retry_job_exists         = false
--   profiles_update_policy   = true
select
  to_regclass('public.checkout_attempts') is not null as checkout_attempts_exists,
  exists (
    select 1 from cron.job where jobname = 'process-paystack-webhooks'
  ) as retry_job_exists,
  exists (
    select 1
    from pg_policies
    where schemaname = 'public'
      and tablename = 'profiles'
      and policyname = 'profiles_update_own'
  ) as profiles_update_policy;
