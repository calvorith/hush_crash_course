alter table public.checkout_attempts
  add column if not exists payment_confirmed_at timestamptz,
  add column if not exists access_ready_at timestamptz;

-- Authenticated students can observe their own progress, but every write still
-- goes through the service-role webhook processor.
drop policy if exists checkout_attempts_deny_browser on public.checkout_attempts;
drop policy if exists checkout_attempts_select_own on public.checkout_attempts;
create policy checkout_attempts_select_own on public.checkout_attempts
  for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.checkout_attempts from anon, authenticated;
grant select on table public.checkout_attempts to authenticated;
grant all on table public.checkout_attempts to service_role;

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
