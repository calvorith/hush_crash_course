-- Remote migration version: 20260919125429.
-- Keep the purchased product name on the receipt itself. Products are
-- deliberately soft-deleted, but historical receipts must remain readable
-- even after a product is no longer public through its own RLS policy.
alter table public.payment_receipts add column if not exists product_name text;

update public.payment_receipts receipt
   set product_name = product.name
  from public.products product
 where product.id = receipt.product_id
   and receipt.product_name is null;

alter table public.payment_receipts alter column product_name set not null;

comment on column public.payment_receipts.product_name is
  'Product name captured at payment time so historical receipts do not depend on the current catalogue.';
