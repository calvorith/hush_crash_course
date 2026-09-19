-- Roll back 20260919133717_product_insights_and_receipts.sql.
--
-- WARNING: this removes all receipt and analytics records collected after the
-- migration. Profile login emails are only a mirror of auth.users and can be
-- recreated later.

begin;

drop function if exists public.analytics_funnel_summary(integer);
drop table if exists public.analytics_events;
drop table if exists public.payment_receipts;

drop index if exists public.profiles_google_email_trgm_idx;
drop index if exists public.profiles_login_email_trgm_idx;
drop index if exists public.profiles_full_name_trgm_idx;
drop index if exists public.profiles_login_email_unique;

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

  insert into public.profiles (id, full_name, google_email, is_admin)
  values (
    new.id,
    coalesce(nullif(meta ->> 'full_name', ''), nullif(meta ->> 'name', '')),
    resolved_email::public.citext,
    admin_email is not null and lower(new.email) = lower(admin_email)
  )
  on conflict (id) do nothing;

  return new;
end $$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

alter table public.profiles drop column if exists login_email;

commit;
