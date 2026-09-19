-- Roll back only 20260919122852_live_checkout_progress.sql.
-- Deploy the preceding application version at the same time: the current UI
-- expects these columns and the ownership-only read policy to exist.

begin;

do $$
begin
  if exists (
    select 1
      from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'checkout_attempts'
  ) then
    execute 'alter publication supabase_realtime drop table public.checkout_attempts';
  end if;
end $$;

drop policy if exists checkout_attempts_select_own on public.checkout_attempts;
drop policy if exists checkout_attempts_deny_browser on public.checkout_attempts;
create policy checkout_attempts_deny_browser on public.checkout_attempts
  for all to anon, authenticated
  using (false)
  with check (false);

revoke all on table public.checkout_attempts from anon, authenticated;
grant all on table public.checkout_attempts to service_role;

alter table public.checkout_attempts
  drop column if exists access_ready_at,
  drop column if exists payment_confirmed_at;

commit;

-- Expected: all values are false.
select
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'checkout_attempts'
      and column_name in ('payment_confirmed_at', 'access_ready_at')
  ) as progress_columns_exist,
  has_table_privilege('authenticated', 'public.checkout_attempts', 'select')
    as authenticated_can_select,
  exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'checkout_attempts'
  ) as realtime_enabled;
