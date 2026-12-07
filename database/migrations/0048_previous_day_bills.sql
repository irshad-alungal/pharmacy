-- =============================================================================
-- 0048 · Version 92 · Previous-day sales bills
--   When the printer or the system was down, Admin can enter a sales bill for an earlier date
--   (up to 30 days back). The bill gets that day's bill number (YYYY-MM-DD-NNNN, next number of that day)
--   and the bill, its items, payments, stock movements, FIFO cost and ledger entries are all dated to that day,
--   so day reports, GST reports and the day close of that day include it.
--   Rules: Admin only · reason required · not into the future · not for a day that is already closed ·
--   stock is taken from the stock available now · every previous-day bill is audit-logged and marked
--   "Entered later" (entered_at = real time of entry).
--   Normal billing (finalize_sale_v3) is unchanged.
-- Run after 0047. Safe to run more than once.
-- =============================================================================

ALTER TABLE public.sales_invoices ADD COLUMN IF NOT EXISTS backdated boolean NOT NULL DEFAULT false;
ALTER TABLE public.sales_invoices ADD COLUMN IF NOT EXISTS entered_at timestamptz;
ALTER TABLE public.sales_invoices ADD COLUMN IF NOT EXISTS backdate_reason text;

-- 1 · Date stamp helper: active only inside sale_finalize_previous_day (transaction-local setting)
CREATE OR REPLACE FUNCTION public._backdate_stamp()
RETURNS trigger LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE v text := current_setting('app.backdate_at', true);
BEGIN
  IF v IS NULL OR v = '' THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'financial_ledger' THEN
    NEW.entry_at := v::timestamptz;
  ELSIF TG_TABLE_NAME = 'sales_invoices' THEN
    NEW.created_at := v::timestamptz;
    NEW.backdated := true;
    NEW.entered_at := now();
    NEW.backdate_reason := nullif(current_setting('app.backdate_reason', true), '');
  ELSE
    NEW.created_at := v::timestamptz;
  END IF;
  RETURN NEW;
END;
$$;

-- "trg_a_…" sorts before "trg_assign_daily_invoice_number", so the date is set before the bill number is made.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales_invoices','payments','stock_movements','inventory_sale_allocations','financial_ledger'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_a_backdate_stamp ON public.%I', t);
      EXECUTE format('CREATE TRIGGER trg_a_backdate_stamp BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public._backdate_stamp()', t);
    END IF;
  END LOOP;
END $$;

-- 2 · Save a previous-day bill
CREATE OR REPLACE FUNCTION public.sale_finalize_previous_day(
  p_bill_at timestamptz, p_reason text,
  p_customer uuid, p_items jsonb, p_payments jsonb, p_discount numeric DEFAULT 0, p_cart uuid DEFAULT NULL::uuid,
  p_expected_total numeric DEFAULT NULL::numeric, p_patient jsonb DEFAULT NULL::jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._edit_admin();
  v_day date; v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; v_inv uuid; v_no text;
BEGIN
  IF p_bill_at IS NULL THEN RAISE EXCEPTION 'Choose the bill date'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Enter the reason for the previous-day bill'; END IF;
  IF p_bill_at > now() THEN RAISE EXCEPTION 'Bill date cannot be in the future'; END IF;
  v_day := (p_bill_at AT TIME ZONE 'Asia/Kolkata')::date;
  IF v_day < v_today - 30 THEN RAISE EXCEPTION 'A previous-day bill can be at most 30 days old'; END IF;
  IF public._edit_day_closed(v_branch, v_day) THEN
    RAISE EXCEPTION 'The day % is already closed (Day Close). Bills cannot be added to a closed day', to_char(v_day, 'DD-MM-YYYY');
  END IF;

  PERFORM set_config('app.backdate_at', p_bill_at::text, true);
  PERFORM set_config('app.backdate_reason', trim(p_reason), true);
  v_inv := public.finalize_sale_v3(p_customer, p_items, p_payments, p_discount, p_cart, p_expected_total, p_patient);
  -- journal may be posted by a payment trigger after the invoice row: still inside this transaction, still stamped
  PERFORM set_config('app.backdate_at', '', true);
  PERFORM set_config('app.backdate_reason', '', true);

  SELECT invoice_no INTO v_no FROM public.sales_invoices WHERE id = v_inv;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data)
  VALUES (v_branch, auth.uid(), 'sale_previous_day', 'sales_invoice', v_inv, trim(p_reason), NULL,
          jsonb_build_object('invoice_no', v_no, 'bill_date', to_char(v_day, 'YYYY-MM-DD'), 'bill_at', p_bill_at, 'entered_at', now()));
  RETURN v_inv;
END;
$$;
REVOKE ALL ON FUNCTION public.sale_finalize_previous_day(timestamptz, text, uuid, jsonb, jsonb, numeric, uuid, numeric, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sale_finalize_previous_day(timestamptz, text, uuid, jsonb, jsonb, numeric, uuid, numeric, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
