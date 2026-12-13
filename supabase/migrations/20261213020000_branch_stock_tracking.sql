ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS branch_id bigint REFERENCES public.branches(id) DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE public.variant_serials ADD COLUMN IF NOT EXISTS branch_id bigint REFERENCES public.branches(id) DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE public.stock_batches ADD COLUMN IF NOT EXISTS transfer_id bigint REFERENCES public.stock_transfers(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE public.variant_serials ADD COLUMN IF NOT EXISTS transfer_id bigint REFERENCES public.stock_transfers(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE;

UPDATE public.stock_batches b SET branch_id = COALESCE((SELECT p.branch_id FROM public.purchases p WHERE p.id=b.purchase_id), public.bp_main_branch()) WHERE b.branch_id IS NULL;
UPDATE public.variant_serials v SET branch_id = COALESCE((SELECT s.branch_id FROM public.sales s WHERE s.id=v.sale_id),
  (SELECT p.branch_id FROM public.purchases p WHERE p.id=v.purchase_id), public.bp_main_branch()) WHERE v.branch_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_batches_branch_variant ON public.stock_batches (branch_id, variant_id) WHERE transfer_id IS NULL AND qty > 0;
CREATE INDEX IF NOT EXISTS idx_serials_branch_variant ON public.variant_serials (branch_id, variant_id) WHERE transfer_id IS NULL AND status='in_stock';
CREATE INDEX IF NOT EXISTS idx_batches_transfer ON public.stock_batches (transfer_id) WHERE transfer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_serials_transfer ON public.variant_serials (transfer_id) WHERE transfer_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_stock_batches_branch ON public.stock_batches;
CREATE TRIGGER trg_stock_batches_branch BEFORE INSERT ON public.stock_batches
  FOR EACH ROW EXECUTE FUNCTION public.bp_set_branch();
DROP TRIGGER IF EXISTS trg_variant_serials_branch ON public.variant_serials;
CREATE TRIGGER trg_variant_serials_branch BEFORE INSERT ON public.variant_serials
  FOR EACH ROW EXECUTE FUNCTION public.bp_set_branch();
