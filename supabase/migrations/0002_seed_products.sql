-- =============================================================================
-- Seed products.
--
-- Prices are PLACEHOLDERS — edit them in the admin dashboard.
-- drive_folder_ids and paystack_plan_code are intentionally left empty; fill
-- them in from the admin dashboard once the Drive folders are shared with the
-- service account and the Paystack plans exist. A product with no plan code
-- cannot be checked out (the checkout route rejects it).
--
-- `contents` below is landing-page marketing copy only. Since 0007 it is NOT
-- positionally tied to drive_folder_ids — with nested folders a bundle needs
-- just one folder id while still advertising every specialty it covers.
--
-- Also set `covers_product_ids` on each bundle from the admin UI ("This bundle
-- replaces"), otherwise the upgrade warning at checkout cannot fire.
--
-- NOTE ON PRICING: MB2 Bundle at ₦10,000 costs exactly the same as its two
-- specialties bought separately (₦5,000 x 2), so it offers no reason to prefer
-- the bundle. MB3 and MB4 each save ₦3,000. Consider ₦8,000 for MB2.
-- =============================================================================

insert into public.products (name, slug, description, type, price_ngn, contents, sort_order)
values
  -- ---- bundles -------------------------------------------------------------
  ('MB2 Bundle', 'mb2-bundle',
   'Everything you need for MB2: the full pathology block plus pharmacology.',
   'bundle', 10000,
   array['Anatomic Pathology', 'Hematology', 'Chemical Pathology', 'Microbiology', 'Pharmacology'],
   10),

  ('MB3 Bundle', 'mb3-bundle',
   'The MB3 clinical rotations: O&G, paediatrics and family medicine.',
   'bundle', 12000,
   array['Obstetrics & Gynaecology', 'Paediatrics', 'Family Medicine'],
   20),

  ('MB4 Bundle', 'mb4-bundle',
   'Final-year core: internal medicine, surgery and community medicine.',
   'bundle', 12000,
   array['Internal Medicine', 'Surgery', 'Community Medicine'],
   30),

  -- ---- MB2 specialties -----------------------------------------------------
  ('Pathology', 'pathology',
   'Anatomic pathology, haematology, chemical pathology and microbiology.',
   'solo', 5000,
   array['Anatomic Pathology', 'Hematology', 'Chemical Pathology', 'Microbiology'],
   100),

  ('Pharmacology', 'pharmacology', 'Pharmacology crash course notes and question banks.',
   'solo', 5000, array['Pharmacology'], 110),

  -- ---- MB3 specialties -----------------------------------------------------
  ('Obstetrics & Gynaecology', 'obgyn', 'O&G crash course notes and question banks.',
   'solo', 5000, array['Obstetrics & Gynaecology'], 200),

  ('Paediatrics', 'paediatrics', 'Paediatrics crash course notes and question banks.',
   'solo', 5000, array['Paediatrics'], 210),

  ('Family Medicine', 'family-medicine', 'Family medicine crash course notes and question banks.',
   'solo', 5000, array['Family Medicine'], 220),

  -- ---- MB4 specialties -----------------------------------------------------
  ('Internal Medicine', 'internal-medicine', 'Internal medicine crash course notes and question banks.',
   'solo', 5000, array['Internal Medicine'], 300),

  ('Surgery', 'surgery', 'Surgery crash course notes and question banks.',
   'solo', 5000, array['Surgery'], 310),

  ('Community Medicine', 'community-medicine', 'Community medicine crash course notes and question banks.',
   'solo', 5000, array['Community Medicine'], 320)
on conflict (slug) do nothing;
