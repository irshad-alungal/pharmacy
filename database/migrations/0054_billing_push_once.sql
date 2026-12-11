-- =============================================================================
-- 0054 · Version 99.5 · Push bills from a billing computer exactly once
--   When the internet drops while a bill is being saved, the billing computer keeps the bill and
--   pushes it later (automatically or with "Push now"). A bill may then reach the database twice:
--   once when the answer was lost on the way back, and again on the retry. This makes that safe:
--
--     • sales_invoices.cart_token — the bill's own id from the billing screen (unique)
--     • finalize_sale_push(...) — saves the bill, or returns the bill already saved for that id
--       ("already": true). Billing uses it for every bill when 0054 is run.
--     • A bill made before midnight and pushed after it keeps its own day (stamped like a
--       previous-day bill, reason "Saved offline …"), only if at most 24 hours old and the day is
--       not closed. Otherwise it is saved with today's date.
-- Run after 0053. Safe to run more than once.
-- =============================================================================

ALTER TABLE public.sales_invoices ADD COLUMN IF NOT EXISTS cart_token uuid;
CREATE UNIQUE INDEX IF NOT EXISTS sales_invoices_cart_token_uq ON public.sales_invoices (cart_token) WHERE cart_token IS NOT NULL;
GRANT SELECT (cart_token) ON public.sales_invoices TO authenticated;

CREATE OR REPLACE FUNCTION public.finalize_sale_push(
  p_cart uuid,
  p_customer uuid, p_items jsonb, p_payments jsonb, p_discount numeric DEFAULT 0,
  p_expected_total numeric DEFAULT NULL::numeric, p_patient jsonb DEFAULT NULL::jsonb,
  p_prev_bill_at timestamptz DEFAULT NULL, p_prev_reason text DEFAULT NULL,
  p_made_at timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_inv uuid; v_no text;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_day date; v_stamp boolean := false;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF p_cart IS NULL THEN RAISE EXCEPTION 'Missing bill id'; END IF;

  -- one bill id at a time (two pushes of the same bill wait for each other)
  PERFORM pg_advisory_xact_lock(hashtextextended(p_cart::text, 54));

  SELECT id, invoice_no INTO v_inv, v_no FROM public.sales_invoices WHERE cart_token = p_cart;
  IF FOUND THEN
    RETURN jsonb_build_object('id', v_inv, 'invoice_no', v_no, 'already', true);
  END IF;

  IF p_prev_bill_at IS NOT NULL THEN
    v_inv := public.sale_finalize_previous_day(p_prev_bill_at, p_prev_reason, p_customer, p_items, p_payments, p_discount, p_cart, p_expected_total, p_patient);
  ELSE
    -- made yesterday on this computer, pushed today: keep the bill's own day
    IF p_made_at IS NOT NULL AND p_made_at <= now() AND p_made_at > now() - interval '24 hours' THEN
      v_day := (p_made_at AT TIME ZONE 'Asia/Kolkata')::date;
      IF v_day < v_today AND NOT public._edit_day_closed(v_branch, v_day) THEN
        v_stamp := true;
        PERFORM set_config('app.backdate_at', p_made_at::text, true);
        PERFORM set_config('app.backdate_reason',
          'Saved offline on the billing computer at ' || to_char(p_made_at AT TIME ZONE 'Asia/Kolkata', 'DD-MM-YYYY HH12:MI AM') || ', uploaded later', true);
      END IF;
    END IF;
    v_inv := public.finalize_sale_v3(p_customer, p_items, p_payments, p_discount, p_cart, p_expected_total, p_patient);
    IF v_stamp THEN
      PERFORM set_config('app.backdate_at', '', true);
      PERFORM set_config('app.backdate_reason', '', true);
    END IF;
  END IF;

  UPDATE public.sales_invoices SET cart_token = p_cart WHERE id = v_inv RETURNING invoice_no INTO v_no;
  RETURN jsonb_build_object('id', v_inv, 'invoice_no', v_no, 'already', false, 'kept_day', v_stamp);
END;
$$;
REVOKE ALL ON FUNCTION public.finalize_sale_push(uuid, uuid, jsonb, jsonb, numeric, numeric, jsonb, timestamptz, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_sale_push(uuid, uuid, jsonb, jsonb, numeric, numeric, jsonb, timestamptz, text, timestamptz) TO authenticated;

NOTIFY pgrst, 'reload schema';
