-- =====================================================================
-- POS controls (idempotent):
--  * sales.client_ref — the POS sends one id per checkout; a retried request
--    (slow network) returns the first invoice instead of making a second one
--  * cancelled invoices: who, when and why
--  * quotations remember the invoice they became
--  * cash book: money given back when an invoice is cancelled ('sale_cancel'; the same list is in
--    20261118050000_orders_and_staff.sql, which runs again on every start — keep the two equal)
-- =====================================================================

alter table public.sales add column if not exists client_ref text;
create unique index if not exists uq_sales_client_ref on public.sales (client_ref) where client_ref is not null;

alter table public.sales add column if not exists cancelled_at timestamp(0);
alter table public.sales add column if not exists cancelled_by bigint references public.users(id) on delete set null deferrable initially immediate;
alter table public.sales add column if not exists cancel_reason text;
create index if not exists idx_sales_cancelled_by on public.sales (cancelled_by);

alter table public.held_invoices add column if not exists converted_sale_id bigint references public.sales(id) on delete set null deferrable initially immediate;
create index if not exists idx_held_converted on public.held_invoices (converted_sale_id);

alter table public.account_transactions drop constraint if exists account_transactions_ref_type_check;
alter table public.account_transactions add constraint account_transactions_ref_type_check
  check (ref_type in ('sale','sale_return','sale_cancel','purchase','purchase_return','collection','supplier_payment','expense','transfer','deposit','withdraw','opening','staff_advance'));
