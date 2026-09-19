-- `reference` already has an index through its UNIQUE constraint. Replace the
-- redundant explicit index with one that supports the product foreign key.
drop index if exists public.checkout_attempts_reference_idx;
create index if not exists checkout_attempts_product_idx
  on public.checkout_attempts (product_id);

-- Browser roles have no table grants, and this explicit deny policy documents
-- that access model while keeping RLS fail-closed if privileges change later.
drop policy if exists checkout_attempts_deny_browser on public.checkout_attempts;
create policy checkout_attempts_deny_browser on public.checkout_attempts
  for all to anon, authenticated
  using (false)
  with check (false);
