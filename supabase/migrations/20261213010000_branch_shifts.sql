DROP INDEX IF EXISTS public.uq_cash_sessions_open;
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_sessions_open_per_branch
  ON public.cash_sessions (user_id, branch_id) WHERE status = 'open';
ALTER TABLE public.account_transactions
  ADD COLUMN IF NOT EXISTS branch_id bigint REFERENCES public.branches(id) DEFERRABLE INITIALLY IMMEDIATE;
DROP TRIGGER IF EXISTS trg_account_transactions_branch ON public.account_transactions;
CREATE TRIGGER trg_account_transactions_branch BEFORE INSERT
  ON public.account_transactions FOR EACH ROW EXECUTE FUNCTION public.bp_set_branch();
