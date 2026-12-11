-- =============================================================================
-- 0053 · Version 99.4 · Fast Billing search (copy of the medicine list on the billing computer)
--   Billing keeps a copy of the branch's medicines and batch stock inside the browser (IndexedDB)
--   and searches it instantly, without waiting for the internet. Every few seconds it asks the
--   database only for the rows that changed since the last check.
--
--   This migration:
--     • adds updated_at to medicines and medicine_batches (set automatically on every change)
--     • adds billing_catalog(p_since): everything (p_since = null) or only what changed since p_since
--   Supabase stays the only real database: bills, stock and allocation still happen there.
-- Run after 0052. Safe to run more than once. Billing still works without it (searches online).
-- =============================================================================

ALTER TABLE public.medicines        ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.medicine_batches ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
-- columns are granted one by one on these tables
GRANT SELECT (updated_at) ON public.medicines TO authenticated;
GRANT SELECT (updated_at) ON public.medicine_batches TO authenticated;

CREATE OR REPLACE FUNCTION public._touch_updated_at()
RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

DROP TRIGGER IF EXISTS medicines_touch_updated_at ON public.medicines;
CREATE TRIGGER medicines_touch_updated_at BEFORE UPDATE ON public.medicines
  FOR EACH ROW EXECUTE FUNCTION public._touch_updated_at();

DROP TRIGGER IF EXISTS medicine_batches_touch_updated_at ON public.medicine_batches;
CREATE TRIGGER medicine_batches_touch_updated_at BEFORE UPDATE ON public.medicine_batches
  FOR EACH ROW EXECUTE FUNCTION public._touch_updated_at();

CREATE INDEX IF NOT EXISTS medicines_branch_updated_idx        ON public.medicines (branch_id, updated_at);
CREATE INDEX IF NOT EXISTS medicine_batches_branch_updated_idx ON public.medicine_batches (branch_id, updated_at);

-- Compact rows (arrays, not objects) keep the first download small.
--   m: [id, name, strength, barcode, brand, generic_name, mrp, selling_price, shelf_location, tax_rate,
--       need_doctor_sheet, dosage_form, discount_percentage, discount_amount, active]
--   b: [id, medicine_id, batch_no, expiry, qty, quarantined, stock_status]
-- Full load: active medicines and batches with stock. Changes: every changed row (inactive / qty 0
-- included, so the computer can drop them). "now" is the server time to pass next time.
CREATE OR REPLACE FUNCTION public.billing_catalog(p_since timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
BEGIN
  IF v_branch IS NULL THEN RAISE EXCEPTION 'No branch for this account'; END IF;
  RETURN jsonb_build_object(
    'now', now(),
    'full', p_since IS NULL,
    'm', COALESCE((
      SELECT jsonb_agg(jsonb_build_array(md.id, md.name, md.strength, md.barcode, md.brand, md.generic_name,
               md.mrp, md.selling_price, md.shelf_location, md.tax_rate, md.need_doctor_sheet, md.dosage_form,
               md.discount_percentage, md.discount_amount, md.active))
      FROM public.medicines md
      WHERE md.branch_id = v_branch
        AND (CASE WHEN p_since IS NULL THEN md.active ELSE md.updated_at >= p_since END)
    ), '[]'::jsonb),
    'b', COALESCE((
      SELECT jsonb_agg(jsonb_build_array(mb.id, mb.medicine_id, mb.batch_no, mb.expiry, mb.qty, mb.quarantined, mb.stock_status))
      FROM public.medicine_batches mb
      WHERE mb.branch_id = v_branch
        AND (CASE WHEN p_since IS NULL THEN mb.qty > 0 ELSE mb.updated_at >= p_since END)
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.billing_catalog(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_catalog(timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';
