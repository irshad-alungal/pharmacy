-- =============================================================================
-- 0049 · Version 94 · Change the payment of a saved sales bill
--   When the wrong payment option was chosen at the counter (Cash instead of UPI, Card instead of Cash,
--   Credit by mistake …) the payment can be corrected without editing the bill:
--     · Admin: any bill (a warning is returned when that day is already closed).
--     · Billing staff (every staff role that can bill): only bills of today, and only before Day Close.
--   Payment split: Cash / UPI / Card / Credit, together exactly the bill total.
--   Credit needs a customer on the bill; a bigger credit is checked against the customer's credit limit.
--   Payments keep the bill's date (day reports / cash closing stay on the bill's day).
--   Accounts: only the difference is posted to the ledger (never edited). Reason required, audit log.
-- Run after 0043 (and 0048). Safe to run more than once.
-- =============================================================================

CREATE OR REPLACE FUNCTION public._sale_pay_guard(p_invoice uuid, p_for_change boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._billing_assert_staff();
  v_admin boolean := COALESCE(public.my_role(), '') IN ('super_admin', 'admin');
  inv public.sales_invoices; v_day date; v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date; v_closed boolean; v_why text;
BEGIN
  SELECT * INTO inv FROM public.sales_invoices WHERE id = p_invoice AND branch_id = v_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bill not found'; END IF;
  v_day := (inv.created_at AT TIME ZONE 'Asia/Kolkata')::date;
  v_closed := public._edit_day_closed(v_branch, v_day);
  IF inv.status <> 'final' THEN v_why := 'This bill is cancelled';
  ELSIF NOT v_admin AND v_day <> v_today THEN v_why := 'Staff can change the payment of today''s bills only. Ask the admin to change an older bill';
  ELSIF NOT v_admin AND v_closed THEN v_why := 'Today is already closed (Day Close). Ask the admin to change the payment';
  END IF;
  RETURN jsonb_build_object('branch', v_branch, 'admin', v_admin, 'day', v_day, 'day_closed', v_closed, 'blocked', v_why);
END;
$$;
REVOKE ALL ON FUNCTION public._sale_pay_guard(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- 1 · Load the bill's payment
CREATE OR REPLACE FUNCTION public.sale_payment_load(p_invoice uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE g jsonb := public._sale_pay_guard(p_invoice, false); inv public.sales_invoices; c public.customers; v_out numeric;
BEGIN
  SELECT * INTO inv FROM public.sales_invoices WHERE id = p_invoice;
  IF inv.customer_id IS NOT NULL THEN
    SELECT * INTO c FROM public.customers WHERE id = inv.customer_id;
    v_out := public.customer_outstanding(inv.customer_id);
  END IF;
  RETURN jsonb_build_object(
    'invoice', jsonb_build_object('id', inv.id, 'invoice_no', inv.invoice_no, 'total', inv.total, 'created_at', inv.created_at, 'status', inv.status),
    'customer', CASE WHEN inv.customer_id IS NULL THEN NULL ELSE jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone,
                  'credit_limit', COALESCE(c.credit_limit, 0), 'outstanding', COALESCE(v_out, 0)) END,
    'payments', (SELECT jsonb_build_object(
                   'cash', COALESCE(sum(amount) FILTER (WHERE method = 'cash'), 0), 'upi', COALESCE(sum(amount) FILTER (WHERE method = 'upi'), 0),
                   'card', COALESCE(sum(amount) FILTER (WHERE method = 'card'), 0), 'credit', COALESCE(sum(amount) FILTER (WHERE method = 'credit'), 0))
                 FROM public.payments WHERE invoice_id = inv.id),
    'admin', g->'admin', 'day_closed', g->'day_closed', 'blocked', g->'blocked');
END;
$$;

-- 2 · Change it
CREATE OR REPLACE FUNCTION public.sale_change_payment(p_invoice uuid, p_payments jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  g jsonb := public._sale_pay_guard(p_invoice, true);
  v_branch uuid := (g->>'branch')::uuid;
  inv public.sales_invoices; c public.customers; pm jsonb; v_m text; v_a numeric;
  v_new jsonb := '{}'::jsonb; v_sum numeric := 0; v_old_credit numeric; v_new_credit numeric; v_out numeric;
  v_before jsonb; v_after jsonb; v_desired jsonb; v_j uuid; v_reason text := trim(COALESCE(p_reason, ''));
BEGIN
  IF g->>'blocked' IS NOT NULL THEN RAISE EXCEPTION '%', g->>'blocked'; END IF;
  IF length(v_reason) < 3 THEN RAISE EXCEPTION 'Write why the payment is being changed'; END IF;
  SELECT * INTO inv FROM public.sales_invoices WHERE id = p_invoice FOR UPDATE;
  IF jsonb_typeof(p_payments) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Choose the payment'; END IF;

  FOR pm IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
    v_m := COALESCE(pm->>'method', '');
    IF v_m = 'wallet' THEN v_m := 'upi'; END IF;   -- wallets are recorded as UPI
    v_a := round(COALESCE(NULLIF(pm->>'amount', '')::numeric, 0), 2);
    IF v_m NOT IN ('cash', 'upi', 'card', 'credit') THEN RAISE EXCEPTION 'Payment must be Cash, UPI, Card or Credit'; END IF;
    IF v_a < 0 THEN RAISE EXCEPTION 'Invalid payment amount'; END IF;
    CONTINUE WHEN v_a = 0;
    v_new := jsonb_set(v_new, ARRAY[v_m], to_jsonb(round(COALESCE((v_new->>v_m)::numeric, 0) + v_a, 2)));
    v_sum := round(v_sum + v_a, 2);
  END LOOP;
  IF v_sum <> round(inv.total, 2) THEN
    RAISE EXCEPTION 'The payments (₹%) must add up to the bill total (₹%)', v_sum, round(inv.total, 2);
  END IF;

  SELECT jsonb_object_agg(method, amt) INTO v_before FROM (SELECT method, round(sum(amount), 2) amt FROM public.payments WHERE invoice_id = inv.id GROUP BY method) x;
  v_before := COALESCE(v_before, '{}'::jsonb);
  IF v_before = v_new THEN
    RETURN jsonb_build_object('id', inv.id, 'invoice_no', inv.invoice_no, 'changed', false, 'payments', v_new);
  END IF;

  v_old_credit := COALESCE((v_before->>'credit')::numeric, 0);
  v_new_credit := COALESCE((v_new->>'credit')::numeric, 0);
  IF v_new_credit > 0 THEN
    IF inv.customer_id IS NULL THEN RAISE EXCEPTION 'Credit needs a customer on the bill. Choose Cash, UPI or Card (or ask the admin to add the customer with Edit bill)'; END IF;
    SELECT * INTO c FROM public.customers WHERE id = inv.customer_id;
    IF v_new_credit > v_old_credit THEN
      v_out := public.customer_outstanding(inv.customer_id);
      IF round(v_out + v_new_credit - v_old_credit, 2) > COALESCE(c.credit_limit, 0) THEN
        RAISE EXCEPTION 'Customer credit limit exceeded. Available: ₹%', greatest(0, round(COALESCE(c.credit_limit, 0) - v_out, 2));
      END IF;
    END IF;
  END IF;

  -- replace the payment rows; they keep the bill's date
  DELETE FROM public.payments WHERE invoice_id = inv.id;
  INSERT INTO public.payments (branch_id, invoice_id, method, amount, created_at)
  SELECT v_branch, inv.id, k, (v_new->>k)::numeric, inv.created_at
  FROM jsonb_object_keys(v_new) k
  ORDER BY array_position(ARRAY['cash', 'upi', 'card', 'credit'], k);

  -- accounts: post only the difference (same rule as Edit bill)
  SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) INTO v_desired FROM (
    SELECT jsonb_build_object('account', CASE WHEN method = 'credit' THEN 'receivables' ELSE method END,
      'party_type', CASE WHEN method = 'credit' THEN 'customer' END, 'party_id', CASE WHEN method = 'credit' THEN inv.customer_id END, 'net', sum(amount)) x
    FROM public.payments WHERE invoice_id = inv.id GROUP BY method
    UNION ALL SELECT jsonb_build_object('account', 'sales', 'net', -inv.total) WHERE inv.total > 0) s;
  v_j := public._edit_ledger_settle(v_branch, ARRAY['sales_invoice', 'sales_invoice_edit'], inv.id, 'sales_invoice_edit',
                                    'Bill ' || inv.invoice_no || ' payment changed', v_desired);

  UPDATE public.sales_invoices SET edited_at = now(), edited_by = auth.uid(), edit_count = edit_count + 1 WHERE id = inv.id;
  v_after := v_new;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data)
  VALUES (v_branch, auth.uid(), 'sale_payment_changed', 'sales_invoice', inv.id::text, left(v_reason, 500),
          jsonb_build_object('invoice_no', inv.invoice_no, 'payments', v_before), jsonb_build_object('invoice_no', inv.invoice_no, 'payments', v_after));

  RETURN jsonb_build_object('id', inv.id, 'invoice_no', inv.invoice_no, 'changed', true, 'before', v_before, 'payments', v_after,
    'journal_id', v_j, 'day_closed', (g->>'day_closed')::boolean);
END;
$$;
REVOKE ALL ON FUNCTION public.sale_payment_load(uuid), public.sale_change_payment(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sale_payment_load(uuid), public.sale_change_payment(uuid, jsonb, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
