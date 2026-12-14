-- Credit limit per customer, set by the shop owner (admin). NULL = no limit.
-- A sale by anyone other than the admin may not take the customer's total due past this amount.
alter table public.customers add column if not exists credit_limit numeric(14,2);
alter table public.customers drop constraint if exists customers_credit_limit_check;
alter table public.customers add constraint customers_credit_limit_check check (credit_limit is null or credit_limit >= 0);
