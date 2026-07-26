-- =============================================================================
-- Integrity for the two array columns on products.
--
-- Postgres cannot put a foreign key on an array element, so `covers_product_ids`
-- has none of the guarantees a join table would give. Rather than restructure
-- (a join table is the textbook answer, but products are deactivated rather
-- than deleted here, so the exposure is small), normalise both arrays on write.
-- =============================================================================

create or replace function public.normalize_product_arrays()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- ---------------------------------------------------------------------------
  -- Folder ids: drop blanks and duplicates.
  --
  -- A duplicate is a copy-paste slip, not an intention. Left in, it makes the
  -- sync engine attempt the same grant twice; the partial unique index on
  -- access_grants rejects the second one and it lands in the log as a puzzling
  -- "grant already recorded by a concurrent run".
  --
  -- Ordering is not preserved, and no longer needs to be: folder links are
  -- labelled from the folder's real Drive name, not by position.
  -- ---------------------------------------------------------------------------
  new.drive_folder_ids := coalesce(
    (
      select array_agg(distinct btrim(f))
        from unnest(new.drive_folder_ids) f
       where f is not null and btrim(f) <> ''
    ),
    '{}'
  );

  -- ---------------------------------------------------------------------------
  -- Coverage: only a bundle may declare it, and only over real solo products.
  --
  -- The join silently drops ids that no longer exist, products that are not
  -- solo, and any self-reference. Checkout only reads this to decide whether to
  -- warn, so quietly discarding nonsense is better than blocking a save.
  -- ---------------------------------------------------------------------------
  if new.type = 'solo' then
    new.covers_product_ids := '{}';
  else
    new.covers_product_ids := coalesce(
      (
        select array_agg(distinct p.id)
          from unnest(new.covers_product_ids) c
          join public.products p on p.id = c
         where p.type = 'solo'
           and p.id <> new.id
      ),
      '{}'
    );
  end if;

  -- `contents` is deliberately left alone: it is display copy, and its order is
  -- the order it appears in on the pricing card.

  return new;
end $$;

drop trigger if exists products_normalize_arrays on public.products;
create trigger products_normalize_arrays
  before insert or update on public.products
  for each row execute function public.normalize_product_arrays();

-- -----------------------------------------------------------------------------
-- Deleting a product must not leave its id stranded in another product's
-- coverage list. (Products are normally deactivated, not deleted — but the
-- admin API is not the only way rows leave this table.)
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

drop trigger if exists products_strip_covers on public.products;
create trigger products_strip_covers
  after delete on public.products
  for each row execute function public.strip_deleted_product_from_covers();

-- -----------------------------------------------------------------------------
-- Normalise existing rows through the new trigger.
-- -----------------------------------------------------------------------------
update public.products set updated_at = updated_at;
