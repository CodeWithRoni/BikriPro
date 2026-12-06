-- Expiry date and batch number per variant (cosmetics, food, medicine…). Optional: only used when the shop
-- turns on "Track expiry dates" in Product Setup. A new batch with a different expiry is added as another variant.
alter table public.product_variants add column if not exists expiry_date date;
alter table public.product_variants add column if not exists batch_no text;
create index if not exists product_variants_expiry_idx on public.product_variants (expiry_date) where expiry_date is not null;
