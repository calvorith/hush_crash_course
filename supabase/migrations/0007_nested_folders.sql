-- =============================================================================
-- Adapt to nested folder layout.
--
-- Products now point at the highest folder they cover, and Drive inheritance
-- handles the rest:
--
--     MB2/                  <- MB2 Bundle        (1 folder id)
--       Pathology/          <- Pathology solo    (1 folder id)
--       Pharmacology/       <- Pharmacology solo (1 folder id)
--
-- Two things in the original schema assumed a flat layout where a bundle listed
-- every specialty folder explicitly.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Folder display names.
--
-- The dashboard used to label folder links by pairing products.contents with
-- products.drive_folder_ids positionally. That coupling only worked when the
-- two lists were the same length — which nesting breaks, because MB2 Bundle now
-- has one folder id but still wants to advertise five specialties on the
-- landing page.
--
-- Storing the real Drive folder name on the grant decouples them: `contents` is
-- purely marketing copy, and folder links are labelled with the folder's actual
-- name, captured when access was granted.
-- -----------------------------------------------------------------------------
alter table public.access_grants
  add column if not exists folder_name text;

comment on column public.access_grants.folder_name is
  'Drive folder name captured at grant time, used to label links without a per-render API call.';

comment on column public.products.contents is
  'Curriculum preview for the landing page. Free-form marketing copy — NOT positionally tied to drive_folder_ids.';

-- -----------------------------------------------------------------------------
-- 2. Bundle -> solo coverage.
--
-- The upgrade warning ("you already subscribe to Pathology, cancel it") used to
-- work by testing whether a bundle's folder id list was a superset of the
-- solo's. Under nesting the bundle holds the *parent* id and the solo holds a
-- *child* id, so the sets never intersect and the warning silently stopped
-- firing.
--
-- Rather than walking Drive's folder tree on every checkout, the relationship is
-- declared on the product. The admin already knows which specialties a bundle
-- supersedes.
-- -----------------------------------------------------------------------------
alter table public.products
  add column if not exists covers_product_ids uuid[] not null default '{}';

comment on column public.products.covers_product_ids is
  'Solo products this bundle supersedes. Drives the "cancel your overlapping plan" warning at checkout; no proration in v1.';

-- -----------------------------------------------------------------------------
-- Backfill folder_name for any grant made before this migration. Left null on
-- purpose — the app falls back to the product name, and the next reconcile
-- pass fills it in.
-- -----------------------------------------------------------------------------
