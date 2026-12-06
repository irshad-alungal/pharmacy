-- =============================================================================
-- 0043 · Version 87 · Admin can edit sales bills, purchase bills, sales returns and purchase returns
--
--   * Admin only (super_admin / admin) with an active work session. A reason is always required.
--   * The bill / return keeps its number and date. Stock, FIFO cost layers, payments and the finance ledger
--     are corrected in the same transaction:
--       - stock and cost layers are moved back / forward exactly (nothing is guessed);
--       - the ledger is never changed: only the difference is posted as a new entry
--         (ref_type sales_invoice_edit / purchase_invoice_edit / sales_return_edit / purchase_return_edit).
--   * Every edit is written to the audit log with the bill before and after.
--   * Safety rules:
--       - A sales bill with a return must have its return edited or deleted first (same for purchases).
--       - Stock that is already sold cannot be taken out of a purchase (the message says how much is sold).
--       - Returned stock that is already sold again cannot be taken back out of a sales return.
--       - Totals cannot go below money already paid to the distributor or notes made against the bill.
--   * A return can be deleted completely (Admin, with a reason). Its stock and money are reversed.
-- Run after 0042. Safe to run more than once.
-- =============================================================================

ALTER TABLE public.sales_invoices    ADD COLUMN IF NOT EXISTS edited_at timestamptz, ADD COLUMN IF NOT EXISTS edited_by uuid, ADD COLUMN IF NOT EXISTS edit_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.purchase_invoices ADD COLUMN IF NOT EXISTS edited_at timestamptz, ADD COLUMN IF NOT EXISTS edited_by uuid, ADD COLUMN IF NOT EXISTS edit_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.sales_returns     ADD COLUMN IF NOT EXISTS edited_at timestamptz, ADD COLUMN IF NOT EXISTS edited_by uuid, ADD COLUMN IF NOT EXISTS edit_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.purchase_returns  ADD COLUMN IF NOT EXISTS edited_at timestamptz, ADD COLUMN IF NOT EXISTS edited_by uuid, ADD COLUMN IF NOT EXISTS edit_count integer NOT NULL DEFAULT 0;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public._edit_admin()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public.my_branch_id(); v_ok boolean := true;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF COALESCE(public.my_role(), '') NOT IN ('super_admin', 'admin') THEN RAISE EXCEPTION 'Only Admin can edit bills and returns'; END IF;
  IF to_regprocedure('app.session_ok()') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE(app.session_ok(), false)' INTO v_ok;
    IF NOT v_ok THEN RAISE EXCEPTION 'An active work session is required'; END IF;
  END IF;
  RETURN v_branch;
END;
$$;

-- Posts only the difference between the wanted ledger lines and what is already posted for this document.
-- p_desired: [{account, party_type, party_id, net}] where net = debit − credit.
CREATE OR REPLACE FUNCTION public._edit_ledger_settle(p_branch uuid, p_ref_types text[], p_ref_id uuid, p_new_ref text, p_memo text, p_desired jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_j uuid := gen_random_uuid(); r record; v_n integer := 0;
BEGIN
  FOR r IN
    WITH d AS (
      SELECT x->>'account' AS a, NULLIF(x->>'party_type', '') AS pt, NULLIF(x->>'party_id', '')::uuid AS pid, round((x->>'net')::numeric, 2) AS n
      FROM jsonb_array_elements(COALESCE(p_desired, '[]'::jsonb)) x),
    e AS (
      SELECT account AS a, party_type AS pt, party_id AS pid, round(sum(debit - credit), 2) AS n
      FROM public.financial_ledger WHERE branch_id = p_branch AND ref_id = p_ref_id AND ref_type = ANY (p_ref_types)
      GROUP BY 1, 2, 3)
    SELECT a, pt, pid, round(sum(n), 2) AS n
    FROM (SELECT a, pt, pid, n FROM d UNION ALL SELECT a, pt, pid, -n FROM e) z
    GROUP BY 1, 2, 3 HAVING round(sum(n), 2) <> 0
    ORDER BY 4 DESC
  LOOP
    INSERT INTO public.financial_ledger(branch_id, journal_id, account, debit, credit, party_type, party_id, ref_type, ref_id, memo, created_by)
    VALUES (p_branch, v_j, r.a, greatest(r.n, 0), greatest(-r.n, 0), r.pt, r.pid, p_new_ref, p_ref_id, left(p_memo, 300), auth.uid());
    v_n := v_n + 1;
  END LOOP;
  RETURN CASE WHEN v_n > 0 THEN v_j END;
END;
$$;

CREATE OR REPLACE FUNCTION public._edit_day_closed(p_branch uuid, p_day date)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v boolean := false;
BEGIN
  IF to_regclass('public.daily_cash_closings') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.daily_cash_closings WHERE branch_id = $1 AND closing_date = $2)' INTO v USING p_branch, p_day;
  END IF;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public._edit_admin(), public._edit_ledger_settle(uuid, text[], uuid, text, text, jsonb), public._edit_day_closed(uuid, date) FROM PUBLIC, anon, authenticated;

-- =============================================================================
-- 1 · SALES BILL
-- =============================================================================
CREATE OR REPLACE FUNCTION public.sale_edit_load(p_invoice uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._edit_admin(); inv public.sales_invoices; v_ret text;
BEGIN
  SELECT * INTO inv FROM public.sales_invoices WHERE id = p_invoice AND branch_id = v_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bill not found'; END IF;
  SELECT string_agg(return_no, ', ') INTO v_ret FROM public.sales_returns WHERE invoice_id = inv.id;
  RETURN jsonb_build_object(
    'invoice', jsonb_build_object('id', inv.id, 'invoice_no', inv.invoice_no, 'created_at', inv.created_at, 'status', inv.status,
       'customer_id', inv.customer_id, 'discount', inv.discount, 'subtotal', inv.subtotal, 'tax', inv.tax, 'total', inv.total,
       'doctor_name', inv.doctor_name, 'patient_name', inv.patient_name, 'patient_phone', inv.patient_phone,
       'patient_address', inv.patient_address, 'diagnosis', inv.diagnosis, 'edit_count', inv.edit_count, 'edited_at', inv.edited_at),
    'customer', (SELECT jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'credit_limit', c.credit_limit) FROM public.customers c WHERE c.id = inv.customer_id),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'sales_item_id', si.id, 'medicine_id', si.medicine_id, 'name', m.name, 'strength', m.strength,
        'batch_id', si.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'qty', si.qty,
        'mrp', COALESCE(si.mrp, si.unit_price), 'batch_mrp', COALESCE(b.mrp, NULLIF(m.mrp, 0), m.selling_price),
        'discount_pct', COALESCE(si.discount_pct, 0), 'gst_pct', si.tax_rate, 'price_includes_tax', COALESCE(si.price_includes_tax, true),
        'line_total', si.line_total,
        'max_qty', greatest(b.qty - public._billing_reserved_by_others(b.id, NULL), 0) + si.qty,
        'expired', b.expiry <= public.billing_today()) ORDER BY m.name)
      FROM public.sales_items si JOIN public.medicines m ON m.id = si.medicine_id JOIN public.medicine_batches b ON b.id = si.batch_id
      WHERE si.invoice_id = inv.id), '[]'::jsonb),
    'payments', jsonb_build_object(
       'cash', COALESCE((SELECT sum(amount) FROM public.payments WHERE invoice_id = inv.id AND method = 'cash'), 0),
       'upi', COALESCE((SELECT sum(amount) FROM public.payments WHERE invoice_id = inv.id AND method = 'upi'), 0),
       'card', COALESCE((SELECT sum(amount) FROM public.payments WHERE invoice_id = inv.id AND method = 'card'), 0),
       'credit', COALESCE((SELECT sum(amount) FROM public.payments WHERE invoice_id = inv.id AND method = 'credit'), 0)),
    'max_discount_pct', COALESCE((SELECT max_discount_pct FROM public.billing_settings WHERE branch_id = v_branch), 30),
    'notes_total', CASE WHEN to_regclass('public.dc_notes') IS NULL THEN 0 ELSE
       (SELECT COALESCE(sum(amount), 0) FROM public.dc_notes WHERE sales_invoice_id = inv.id AND status = 'posted' AND note_type = 'cn_customer') END,
    'blocked', CASE WHEN inv.status <> 'final' THEN 'This bill is ' || inv.status || ' and cannot be edited.'
                    WHEN v_ret IS NOT NULL THEN 'This bill has a return (' || v_ret || '). Edit or delete the return first, then edit the bill.' END,
    'day_closed', public._edit_day_closed(v_branch, (inv.created_at AT TIME ZONE 'Asia/Kolkata')::date));
END;
$$;

-- Batches that can be put on the bill for one medicine (stock already on this bill counts as available).
CREATE OR REPLACE FUNCTION public.sale_edit_batches(p_invoice uuid, p_medicine uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._edit_admin();
BEGIN
  RETURN COALESCE((SELECT jsonb_agg(x ORDER BY x->>'expiry', x->>'batch_no') FROM (
    SELECT jsonb_build_object('batch_id', b.id, 'batch_no', b.batch_no, 'expiry', b.expiry,
      'available', greatest(b.qty - public._billing_reserved_by_others(b.id, NULL), 0)
                   + COALESCE((SELECT sum(si.qty) FROM public.sales_items si WHERE si.invoice_id = p_invoice AND si.batch_id = b.id), 0),
      'mrp', COALESCE(b.mrp, NULLIF(m.mrp, 0), m.selling_price), 'gst_pct', COALESCE(b.tax_rate, m.tax_rate, 0),
      'price_includes_tax', COALESCE(b.price_includes_tax, m.price_includes_tax, true),
      'discount_pct', public.billing_medicine_discount_pct(m.discount_percentage, m.discount_amount, COALESCE(b.mrp, NULLIF(m.mrp, 0), m.selling_price), m.mrp, m.selling_price)) x
    FROM public.medicine_batches b JOIN public.medicines m ON m.id = b.medicine_id
    WHERE b.branch_id = v_branch AND b.medicine_id = p_medicine AND b.expiry > public.billing_today()
      AND NOT b.quarantined AND b.stock_status = 'active'
      AND (b.qty > 0 OR EXISTS (SELECT 1 FROM public.sales_items si WHERE si.invoice_id = p_invoice AND si.batch_id = b.id))) s), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.edit_medicine_search(p_q text, p_in_stock boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._edit_admin(); v_q text := NULLIF(lower(trim(COALESCE(p_q, ''))), '');
BEGIN
  IF v_q IS NULL OR length(v_q) < 2 THEN RETURN '[]'::jsonb; END IF;
  RETURN COALESCE((SELECT jsonb_agg(x) FROM (
    SELECT jsonb_build_object('id', m.id, 'name', m.name, 'strength', m.strength, 'mrp', m.mrp, 'tax_rate', m.tax_rate,
      'purchase_price', m.purchase_price,
      'stock', COALESCE((SELECT sum(b.qty) FROM public.medicine_batches b WHERE b.medicine_id = m.id AND b.branch_id = v_branch
                           AND b.expiry > public.billing_today() AND NOT b.quarantined AND b.stock_status = 'active'), 0),
      'pack', COALESCE((SELECT b.pack_size FROM public.medicine_batches b WHERE b.medicine_id = m.id ORDER BY b.created_at DESC LIMIT 1), 1)) x
    FROM public.medicines m
    WHERE m.branch_id = v_branch AND m.active
      AND (lower(m.name) LIKE '%' || v_q || '%' OR lower(COALESCE(m.generic_name, '')) LIKE '%' || v_q || '%' OR lower(COALESCE(m.barcode, '')) = v_q)
      AND (NOT p_in_stock OR EXISTS (SELECT 1 FROM public.medicine_batches b WHERE b.medicine_id = m.id AND b.branch_id = v_branch AND b.qty > 0
                                        AND b.expiry > public.billing_today() AND NOT b.quarantined AND b.stock_status = 'active'))
    ORDER BY (lower(m.name) LIKE v_q || '%') DESC, m.name LIMIT 20) s), '[]'::jsonb);
END;
$$;

-- p: { customer_id, discount, items:[{sales_item_id?, batch_id, qty, mrp, discount_pct, gst_pct}],
--      payments:[{method: cash|upi|card, amount}], patient:{...}, reason, expected_total }
CREATE OR REPLACE FUNCTION public.sale_edit(p_invoice uuid, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._edit_admin();
  v_today date := public.billing_today();
  inv public.sales_invoices;
  v_items jsonb := p->'items';
  v_reason text := NULLIF(trim(COALESCE(p->>'reason', '')), '');
  v_cust uuid := NULLIF(p->>'customer_id', '')::uuid;
  v_customer public.customers%ROWTYPE;
  v_discount numeric := round(COALESCE(NULLIF(p->>'discount', '')::numeric, 0), 2);
  v_max_disc numeric;
  v_before jsonb; v_after jsonb;
  o record; it jsonb; pm jsonb; sa record;
  b public.medicine_batches%ROWTYPE; m public.medicines%ROWTYPE;
  v_qty numeric; v_base numeric; v_avail numeric; v_def_mrp numeric; v_mrp numeric; v_disc numeric; v_gst numeric; v_incl boolean;
  v_calc record; v_keep uuid[] := '{}';
  sub numeric; tx numeric; v_ld numeric; v_taxable numeric; tot numeric; paid numeric := 0; v_due numeric; v_out numeric;
  v_notes numeric := 0; v_desired jsonb; v_j uuid; v_amount numeric; v_old_due numeric := 0;
BEGIN
  IF v_reason IS NULL THEN RAISE EXCEPTION 'Write the reason for editing this bill'; END IF;
  SELECT * INTO inv FROM public.sales_invoices WHERE id = p_invoice AND branch_id = v_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Bill not found'; END IF;
  IF inv.status <> 'final' THEN RAISE EXCEPTION 'This bill is % and cannot be edited', inv.status; END IF;
  IF EXISTS (SELECT 1 FROM public.sales_returns WHERE invoice_id = inv.id) THEN
    RAISE EXCEPTION 'This bill has a return. Edit or delete the return first, then edit the bill';
  END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' OR jsonb_array_length(v_items) = 0 THEN RAISE EXCEPTION 'A bill needs at least one medicine'; END IF;
  IF jsonb_array_length(v_items) > 300 THEN RAISE EXCEPTION 'Too many bill lines'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e WHERE NULLIF(e->>'batch_id', '') IS NULL OR NULLIF(e->>'qty', '') IS NULL) THEN
    RAISE EXCEPTION 'Every line needs a batch and a quantity';
  END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(v_items)) <> (SELECT count(DISTINCT e->>'batch_id') FROM jsonb_array_elements(v_items) e) THEN
    RAISE EXCEPTION 'The same batch is on the bill twice — put the quantity on one line';
  END IF;
  IF v_discount < 0 THEN RAISE EXCEPTION 'Invalid bill discount'; END IF;
  SELECT COALESCE(max_discount_pct, 30) INTO v_max_disc FROM public.billing_settings WHERE branch_id = v_branch;
  v_max_disc := COALESCE(v_max_disc, 30);

  SELECT jsonb_build_object('customer_id', inv.customer_id, 'discount', inv.discount, 'subtotal', inv.subtotal, 'tax', inv.tax, 'total', inv.total,
    'items', (SELECT jsonb_agg(jsonb_build_object('medicine_id', medicine_id, 'batch_id', batch_id, 'qty', qty, 'mrp', mrp, 'discount_pct', discount_pct, 'gst_pct', tax_rate, 'line_total', line_total)) FROM public.sales_items WHERE invoice_id = inv.id),
    'payments', (SELECT jsonb_agg(jsonb_build_object('method', method, 'amount', amount)) FROM public.payments WHERE invoice_id = inv.id))
  INTO v_before;

  -- lock all batches involved (old and new) in id order
  PERFORM 1 FROM public.medicine_batches WHERE branch_id = v_branch AND id IN (
    SELECT batch_id FROM public.sales_items WHERE invoice_id = inv.id
    UNION SELECT (e->>'batch_id')::uuid FROM jsonb_array_elements(v_items) e) ORDER BY id FOR UPDATE;

  -- 1) old lines: keep when batch and quantity are unchanged, otherwise put the stock back and remove the line
  FOR o IN SELECT * FROM public.sales_items WHERE invoice_id = inv.id LOOP
    SELECT e INTO it FROM jsonb_array_elements(v_items) e WHERE e->>'sales_item_id' = o.id::text LIMIT 1;
    IF it IS NOT NULL AND (it->>'batch_id')::uuid = o.batch_id AND round((it->>'qty')::numeric, 3) = o.qty THEN
      v_keep := v_keep || o.id;
      CONTINUE;
    END IF;
    v_base := COALESCE(o.base_qty, o.qty * COALESCE(o.unit_factor, 1));
    FOR sa IN SELECT * FROM public.inventory_sale_allocations WHERE sales_item_id = o.id LOOP
      UPDATE public.inventory_cost_layers SET remaining_qty = remaining_qty + sa.qty WHERE id = sa.cost_layer_id;
    END LOOP;
    DELETE FROM public.inventory_sale_allocations WHERE sales_item_id = o.id;
    UPDATE public.medicine_batches SET qty = qty + v_base WHERE id = o.batch_id;
    INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
    VALUES (v_branch, o.medicine_id, o.batch_id, 'sale_out', v_base, 'sales_invoice', inv.id, auth.uid(), 'Bill ' || inv.invoice_no || ' edited — line taken off');
    DELETE FROM public.sales_items WHERE id = o.id;
  END LOOP;

  -- 2) lines: price changes on kept lines, new lines added (stock checked)
  FOR it IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    v_qty := round((it->>'qty')::numeric, 3);
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be greater than zero'; END IF;
    SELECT * INTO b FROM public.medicine_batches WHERE id = (it->>'batch_id')::uuid AND branch_id = v_branch;
    IF NOT FOUND THEN RAISE EXCEPTION 'Batch not found in this branch'; END IF;
    SELECT * INTO m FROM public.medicines WHERE id = b.medicine_id;
    v_def_mrp := COALESCE(b.mrp, NULLIF(m.mrp, 0), m.selling_price);
    v_mrp := round(COALESCE(NULLIF(it->>'mrp', '')::numeric, v_def_mrp), 2);
    v_disc := round(COALESCE(NULLIF(it->>'discount_pct', '')::numeric, 0), 2);
    v_gst := round(COALESCE(NULLIF(it->>'gst_pct', '')::numeric, COALESCE(b.tax_rate, m.tax_rate, 0)), 2);
    IF v_mrp < 0 THEN RAISE EXCEPTION 'MRP must not be negative (%)', m.name; END IF;
    IF v_def_mrp > 0 AND v_mrp > v_def_mrp THEN RAISE EXCEPTION 'Price for % cannot be more than the printed MRP %', m.name, v_def_mrp; END IF;
    IF v_disc < 0 OR v_disc > greatest(v_max_disc, 0) THEN RAISE EXCEPTION 'Discount on % must be between 0 and % %%', m.name, v_max_disc; END IF;
    IF v_gst < 0 OR v_gst > 40 THEN RAISE EXCEPTION 'GST on % must be between 0 and 40 %%', m.name; END IF;

    IF NULLIF(it->>'sales_item_id', '') IS NOT NULL AND (it->>'sales_item_id')::uuid = ANY (v_keep) THEN
      SELECT * INTO o FROM public.sales_items WHERE id = (it->>'sales_item_id')::uuid;
      v_incl := COALESCE(o.price_includes_tax, true);
      SELECT * INTO v_calc FROM public.billing_calc_line(v_mrp, v_qty, v_disc, v_gst, v_incl);
      UPDATE public.sales_items SET unit_price = v_mrp, mrp = v_mrp, discount_pct = v_disc, tax_rate = v_gst,
        discount_amount = v_calc.discount_amount, taxable_amount = v_calc.taxable_amount, gst_amount = v_calc.gst_amount, line_total = v_calc.total_amount
      WHERE id = o.id;
      CONTINUE;
    END IF;

    IF b.expiry <= v_today THEN RAISE EXCEPTION 'Batch % of % has expired — choose another batch', b.batch_no, m.name; END IF;
    IF b.quarantined OR b.stock_status <> 'active' THEN RAISE EXCEPTION 'Batch % of % cannot be sold (%)', b.batch_no, m.name, CASE WHEN b.quarantined THEN 'quarantined' ELSE b.stock_status END; END IF;
    v_avail := b.qty - public._billing_reserved_by_others(b.id, NULL);
    IF v_avail < v_qty THEN RAISE EXCEPTION 'Not enough stock of % batch % (available %, needed %)', m.name, b.batch_no, greatest(v_avail, 0), v_qty; END IF;
    v_incl := COALESCE(b.price_includes_tax, m.price_includes_tax, true);
    SELECT * INTO v_calc FROM public.billing_calc_line(v_mrp, v_qty, v_disc, v_gst, v_incl);
    UPDATE public.medicine_batches SET qty = qty - v_qty WHERE id = b.id;
    INSERT INTO public.sales_items (branch_id, invoice_id, medicine_id, batch_id, qty, unit_price, tax_rate, line_total,
      mrp, discount_pct, discount_amount, taxable_amount, gst_amount, price_includes_tax, manual_batch)
    VALUES (v_branch, inv.id, m.id, b.id, v_qty, v_mrp, v_gst, v_calc.total_amount,
      v_mrp, v_disc, v_calc.discount_amount, v_calc.taxable_amount, v_calc.gst_amount, v_incl, true);
  END LOOP;

  SELECT COALESCE(sum(line_total), 0), COALESCE(sum(gst_amount), 0), COALESCE(sum(discount_amount), 0), COALESCE(sum(taxable_amount), 0)
    INTO sub, tx, v_ld, v_taxable FROM public.sales_items WHERE invoice_id = inv.id;
  tot := round(sub - v_discount, 2);
  IF tot < 0 THEN RAISE EXCEPTION 'Bill discount is more than the bill amount'; END IF;
  IF NULLIF(p->>'expected_total', '') IS NOT NULL AND abs(tot - round((p->>'expected_total')::numeric, 2)) > 0.005 THEN
    RAISE EXCEPTION 'Bill total changed (server %, screen %). Check the bill and save again', tot, round((p->>'expected_total')::numeric, 2);
  END IF;
  IF to_regclass('public.dc_notes') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(sum(amount), 0) FROM public.dc_notes WHERE sales_invoice_id = $1 AND status = 'posted' AND note_type = 'cn_customer'$q$ INTO v_notes USING inv.id;
    IF v_notes > tot THEN RAISE EXCEPTION 'Credit notes of ₹% are made against this bill — the new total cannot be less', v_notes; END IF;
  END IF;

  -- customer
  IF v_cust IS NOT NULL THEN
    SELECT * INTO v_customer FROM public.customers WHERE id = v_cust AND branch_id = v_branch FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found'; END IF;
    IF NOT v_customer.active AND v_cust IS DISTINCT FROM inv.customer_id THEN RAISE EXCEPTION 'Customer % is inactive', v_customer.name; END IF;
  END IF;

  -- totals first (payments below must add up to the new total)
  UPDATE public.sales_invoices SET customer_id = v_cust, discount = v_discount, subtotal = sub, tax = tx, total = tot,
    line_discount = v_ld, taxable_total = v_taxable, edited_at = now(), edited_by = auth.uid(), edit_count = edit_count + 1
  WHERE id = inv.id;
  IF jsonb_typeof(p->'patient') = 'object' THEN
    UPDATE public.sales_invoices SET
      doctor_name = NULLIF(left(trim(p->'patient'->>'doctor_name'), 120), ''),
      patient_name = NULLIF(left(trim(p->'patient'->>'patient_name'), 120), ''),
      patient_phone = NULLIF(left(regexp_replace(COALESCE(p->'patient'->>'patient_phone', ''), '[^0-9+ ]', '', 'g'), 20), ''),
      patient_address = NULLIF(left(trim(p->'patient'->>'patient_address'), 300), ''),
      diagnosis = NULLIF(left(trim(p->'patient'->>'diagnosis'), 500), '')
    WHERE id = inv.id;
  END IF;

  -- payments
  SELECT COALESCE(sum(amount), 0) INTO v_old_due FROM public.payments WHERE invoice_id = inv.id AND method = 'credit';
  IF v_cust IS DISTINCT FROM inv.customer_id THEN v_old_due := 0; END IF;
  DELETE FROM public.payments WHERE invoice_id = inv.id;
  IF jsonb_typeof(p->'payments') = 'array' THEN
    FOR pm IN SELECT value FROM jsonb_array_elements(p->'payments') LOOP
      v_amount := round(COALESCE(NULLIF(pm->>'amount', '')::numeric, 0), 2);
      CONTINUE WHEN v_amount = 0;
      IF COALESCE(pm->>'method', '') NOT IN ('cash', 'upi', 'card') THEN RAISE EXCEPTION 'Payment must be Cash, UPI or Card'; END IF;
      IF v_amount < 0 THEN RAISE EXCEPTION 'Invalid payment amount'; END IF;
      paid := round(paid + v_amount, 2);
      IF paid > tot THEN RAISE EXCEPTION 'Payments (%) are more than the bill total (%)', paid, tot; END IF;
      INSERT INTO public.payments (branch_id, invoice_id, method, amount) VALUES (v_branch, inv.id, pm->>'method', v_amount);
    END LOOP;
  END IF;
  v_due := round(tot - paid, 2);
  IF v_due > 0 THEN
    IF v_cust IS NULL THEN RAISE EXCEPTION 'Choose a customer for the unpaid balance of ₹% (or collect it as Cash / UPI / Card)', v_due; END IF;
    v_out := public.customer_outstanding(v_cust);
    -- only a bigger unpaid balance than before is checked against the credit limit
    IF v_due > v_old_due AND round(v_out + v_due, 2) > COALESCE(v_customer.credit_limit, 0) THEN
      RAISE EXCEPTION 'Customer credit limit exceeded. Available: ₹%', greatest(0, round(COALESCE(v_customer.credit_limit, 0) - v_out, 2));
    END IF;
    INSERT INTO public.payments (branch_id, invoice_id, method, amount) VALUES (v_branch, inv.id, 'credit', v_due);
  END IF;

  -- ledger: post only the difference
  SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) INTO v_desired FROM (
    SELECT jsonb_build_object('account', CASE WHEN method = 'credit' THEN 'receivables' ELSE method END,
      'party_type', CASE WHEN method = 'credit' THEN 'customer' END, 'party_id', CASE WHEN method = 'credit' THEN v_cust END, 'net', sum(amount)) x
    FROM public.payments WHERE invoice_id = inv.id GROUP BY method
    UNION ALL SELECT jsonb_build_object('account', 'sales', 'net', -tot) WHERE tot > 0) s;
  v_j := public._edit_ledger_settle(v_branch, ARRAY['sales_invoice', 'sales_invoice_edit'], inv.id, 'sales_invoice_edit',
                                    'Bill ' || inv.invoice_no || ' edited', v_desired);

  SELECT jsonb_build_object('customer_id', v_cust, 'discount', v_discount, 'subtotal', sub, 'tax', tx, 'total', tot,
    'items', (SELECT jsonb_agg(jsonb_build_object('medicine_id', medicine_id, 'batch_id', batch_id, 'qty', qty, 'mrp', mrp, 'discount_pct', discount_pct, 'gst_pct', tax_rate, 'line_total', line_total)) FROM public.sales_items WHERE invoice_id = inv.id),
    'payments', (SELECT jsonb_agg(jsonb_build_object('method', method, 'amount', amount)) FROM public.payments WHERE invoice_id = inv.id))
  INTO v_after;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data)
  VALUES (v_branch, auth.uid(), 'sale_edited', 'sales_invoice', inv.id::text, left(v_reason, 500), v_before, v_after);

  RETURN jsonb_build_object('id', inv.id, 'invoice_no', inv.invoice_no, 'total', tot, 'old_total', inv.total, 'journal_id', v_j,
    'day_closed', public._edit_day_closed(v_branch, (inv.created_at AT TIME ZONE 'Asia/Kolkata')::date));
END;
$$;

-- =============================================================================
-- 2 · PURCHASE BILL
-- =============================================================================
CREATE OR REPLACE FUNCTION public._edit_layer_used(p_layer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM public.inventory_sale_allocations WHERE cost_layer_id = p_layer)
          OR EXISTS (SELECT 1 FROM public.inventory_purchase_return_allocations WHERE cost_layer_id = p_layer)
          OR EXISTS (SELECT 1 FROM public.inventory_adjustment_allocations WHERE cost_layer_id = p_layer) $$;
REVOKE ALL ON FUNCTION public._edit_layer_used(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.purchase_edit_load(p_invoice uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._edit_admin(); inv public.purchase_invoices; v_ret text; v_paid numeric := 0; v_notes numeric := 0;
BEGIN
  SELECT * INTO inv FROM public.purchase_invoices WHERE id = p_invoice AND branch_id = v_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase bill not found'; END IF;
  SELECT string_agg(return_no, ', ') INTO v_ret FROM public.purchase_returns WHERE purchase_invoice_id = inv.id;
  SELECT COALESCE(sum(amount), 0) INTO v_paid FROM public.supplier_payments WHERE purchase_invoice_id = inv.id AND status = 'posted';
  IF to_regclass('public.dc_notes') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(sum(CASE WHEN note_type = 'dn_from_distributor' THEN -amount ELSE amount END), 0) FROM public.dc_notes WHERE purchase_invoice_id = $1 AND status = 'posted'$q$ INTO v_notes USING inv.id;
  END IF;
  RETURN jsonb_build_object(
    'invoice', to_jsonb(inv) || jsonb_build_object('distributor', (SELECT name FROM public.distributors WHERE id = inv.distributor_id)),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'purchase_item_id', pi.id, 'medicine_id', pi.medicine_id, 'name', m.name, 'strength', m.strength,
        'batch_id', pi.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'pack', pi.unit_factor,
        'qty', pi.qty, 'free_qty', COALESCE(pi.free_qty, 0), 'price', pi.unit_price, 'tax_rate', pi.tax_rate,
        'discount', COALESCE(pi.line_discount, 0), 'mrp', pi.mrp, 'hsn', pi.hsn, 'line_net', pi.line_net,
        'sold_base', COALESCE((SELECT sum(l.received_qty - l.remaining_qty) FROM public.inventory_cost_layers l WHERE l.purchase_item_id = pi.id), 0),
        'sold_paid_base', COALESCE((SELECT sum(l.received_qty - l.remaining_qty) FROM public.inventory_cost_layers l WHERE l.purchase_item_id = pi.id AND l.layer_type = 'paid'), 0),
        'sold_free_base', COALESCE((SELECT sum(l.received_qty - l.remaining_qty) FROM public.inventory_cost_layers l WHERE l.purchase_item_id = pi.id AND l.layer_type = 'free'), 0),
        'batch_shared', EXISTS (SELECT 1 FROM public.purchase_items x WHERE x.batch_id = pi.batch_id AND x.id <> pi.id)
                        OR EXISTS (SELECT 1 FROM public.opening_stock_items os WHERE os.batch_id = pi.batch_id)) ORDER BY m.name)
      FROM public.purchase_items pi JOIN public.medicines m ON m.id = pi.medicine_id JOIN public.medicine_batches b ON b.id = pi.batch_id
      WHERE pi.invoice_id = inv.id), '[]'::jsonb),
    'paid', v_paid, 'notes_total', v_notes,
    'can_change_distributor', v_paid = 0 AND v_notes = 0,
    'blocked', CASE WHEN inv.status <> 'confirmed' THEN 'This purchase bill is ' || inv.status || ' and cannot be edited.'
                    WHEN v_ret IS NOT NULL THEN 'This bill has a purchase return (' || v_ret || '). Edit or delete the return first, then edit the bill.' END);
END;
$$;

-- p: { distributor_id, invoice_no, invoice_date, due_date, notes, discount, freight, round_off, reason,
--      items:[{purchase_item_id?, medicine_id, batch_no, expiry, pack, qty, free_qty, price, tax_rate, discount, mrp, hsn}] }
CREATE OR REPLACE FUNCTION public.purchase_edit(p_invoice uuid, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._edit_admin();
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  inv public.purchase_invoices;
  v_items jsonb := p->'items';
  v_reason text := NULLIF(trim(COALESCE(p->>'reason', '')), '');
  v_dist uuid := COALESCE(NULLIF(p->>'distributor_id', '')::uuid, NULL);
  v_no text := trim(COALESCE(p->>'invoice_no', ''));
  v_date date := NULLIF(p->>'invoice_date', '')::date;
  v_disc numeric := round(COALESCE(NULLIF(p->>'discount', '')::numeric, 0), 2);
  v_freight numeric := round(COALESCE(NULLIF(p->>'freight', '')::numeric, 0), 2);
  v_round numeric := round(COALESCE(NULLIF(p->>'round_off', '')::numeric, 0), 2);
  v_before jsonb; v_after jsonb;
  o record; it jsonb; l record;
  m public.medicines%ROWTYPE; b public.medicine_batches%ROWTYPE;
  q numeric; fq numeric; pk numeric; pr numeric; tr numeric; ld numeric; net numeric; v_mrp numeric; bn text; ex date;
  v_old_base numeric; v_dp numeric; v_df numeric; v_bid uuid; v_pid uuid;
  sub numeric; tx numeric; tot numeric; v_paid numeric; v_notes numeric := 0; v_j uuid;
  v_seen uuid[] := '{}';
BEGIN
  IF v_reason IS NULL THEN RAISE EXCEPTION 'Write the reason for editing this purchase bill'; END IF;
  SELECT * INTO inv FROM public.purchase_invoices WHERE id = p_invoice AND branch_id = v_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase bill not found'; END IF;
  IF inv.status <> 'confirmed' THEN RAISE EXCEPTION 'This purchase bill is % and cannot be edited', inv.status; END IF;
  IF EXISTS (SELECT 1 FROM public.purchase_returns WHERE purchase_invoice_id = inv.id) THEN
    RAISE EXCEPTION 'This bill has a purchase return. Edit or delete the return first, then edit the bill';
  END IF;
  v_dist := COALESCE(v_dist, inv.distributor_id);
  IF v_no = '' THEN RAISE EXCEPTION 'Supplier invoice number required'; END IF;
  v_date := COALESCE(v_date, inv.invoice_date);
  IF v_date > v_today THEN RAISE EXCEPTION 'Invoice date cannot be in the future'; END IF;
  IF v_disc < 0 OR v_freight < 0 THEN RAISE EXCEPTION 'Discount and freight cannot be negative'; END IF;
  IF abs(v_round) > 100 THEN RAISE EXCEPTION 'Round off must be within ±100'; END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' OR jsonb_array_length(v_items) = 0 THEN RAISE EXCEPTION 'A purchase bill needs at least one line'; END IF;
  IF jsonb_array_length(v_items) > 500 THEN RAISE EXCEPTION 'Too many purchase lines'; END IF;
  SELECT COALESCE(sum(amount), 0) INTO v_paid FROM public.supplier_payments WHERE purchase_invoice_id = inv.id AND status = 'posted';
  IF to_regclass('public.dc_notes') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(sum(CASE WHEN note_type = 'dn_from_distributor' THEN -amount ELSE amount END), 0) FROM public.dc_notes WHERE purchase_invoice_id = $1 AND status = 'posted'$q$ INTO v_notes USING inv.id;
  END IF;
  IF v_dist <> inv.distributor_id THEN
    IF v_paid > 0 OR v_notes <> 0 THEN RAISE EXCEPTION 'Payments or notes are recorded for this bill, so the distributor cannot be changed'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.distributors WHERE id = v_dist AND branch_id = v_branch AND active) THEN RAISE EXCEPTION 'Distributor missing or inactive'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.purchase_invoices WHERE branch_id = v_branch AND distributor_id = v_dist AND id <> inv.id
             AND lower(trim(supplier_invoice_no)) = lower(v_no)) THEN
    RAISE EXCEPTION 'Supplier invoice % from this distributor is already posted', v_no;
  END IF;

  SELECT to_jsonb(inv) || jsonb_build_object('items', (SELECT jsonb_agg(jsonb_build_object('medicine_id', medicine_id, 'batch_id', batch_id, 'qty', qty,
     'free_qty', free_qty, 'pack', unit_factor, 'price', unit_price, 'tax_rate', tax_rate, 'discount', line_discount, 'line_net', line_net, 'mrp', mrp)) FROM public.purchase_items WHERE invoice_id = inv.id))
  INTO v_before;

  -- 1) lines taken off the bill
  FOR o IN SELECT * FROM public.purchase_items WHERE invoice_id = inv.id
           AND id::text NOT IN (SELECT COALESCE(e->>'purchase_item_id', '') FROM jsonb_array_elements(v_items) e) LOOP
    SELECT * INTO m FROM public.medicines WHERE id = o.medicine_id;
    SELECT * INTO b FROM public.medicine_batches WHERE id = o.batch_id FOR UPDATE;
    FOR l IN SELECT * FROM public.inventory_cost_layers WHERE purchase_item_id = o.id FOR UPDATE LOOP
      IF l.remaining_qty <> l.received_qty OR public._edit_layer_used(l.id) THEN
        RAISE EXCEPTION '% (batch %): stock from this line is already sold or used, so the line cannot be removed. You can lower the quantity to what is sold instead', m.name, b.batch_no;
      END IF;
    END LOOP;
    v_old_base := o.base_qty + COALESCE(o.free_base_qty, 0);
    IF b.qty < v_old_base THEN RAISE EXCEPTION '% (batch %): only % in stock, cannot remove %', m.name, b.batch_no, b.qty, v_old_base; END IF;
    DELETE FROM public.inventory_cost_layers WHERE purchase_item_id = o.id;
    UPDATE public.medicine_batches SET qty = qty - v_old_base WHERE id = b.id;
    INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
    VALUES (v_branch, o.medicine_id, o.batch_id, 'purchase_in', -v_old_base, 'purchase_invoice', inv.id, auth.uid(), 'Purchase bill edited — line removed');
    IF inv.purchase_order_id IS NOT NULL THEN
      UPDATE public.purchase_order_items SET received_qty = greatest(received_qty - o.qty, 0) WHERE order_id = inv.purchase_order_id AND medicine_id = o.medicine_id;
    END IF;
    DELETE FROM public.purchase_items WHERE id = o.id;
  END LOOP;

  -- 2) changed and new lines
  FOR it IN SELECT value FROM jsonb_array_elements(v_items) LOOP
    SELECT * INTO m FROM public.medicines WHERE id = NULLIF(it->>'medicine_id', '')::uuid AND branch_id = v_branch;
    IF NOT FOUND THEN RAISE EXCEPTION 'Medicine not found in this branch'; END IF;
    q  := COALESCE(NULLIF(it->>'qty', '')::numeric, 0);
    fq := COALESCE(NULLIF(it->>'free_qty', '')::numeric, 0);
    pk := COALESCE(NULLIF(it->>'pack', '')::numeric, 1);
    pr := NULLIF(it->>'price', '')::numeric;
    tr := NULLIF(it->>'tax_rate', '')::numeric;
    ld := COALESCE(NULLIF(it->>'discount', '')::numeric, 0);
    v_mrp := NULLIF(it->>'mrp', '')::numeric;
    bn := trim(COALESCE(it->>'batch_no', ''));
    ex := NULLIF(it->>'expiry', '')::date;
    IF bn = '' THEN RAISE EXCEPTION 'Batch number required for %', m.name; END IF;
    IF ex IS NULL THEN RAISE EXCEPTION 'Expiry required for %', m.name; END IF;
    IF q <= 0 OR fq < 0 OR pk <= 0 OR pk <> trunc(pk) OR pr IS NULL OR pr < 0 OR tr IS NULL OR tr < 0 OR tr > 40 OR ld < 0
       OR (v_mrp IS NOT NULL AND v_mrp < 0) THEN
      RAISE EXCEPTION 'Invalid quantity, pack, price, tax or discount for %', m.name;
    END IF;
    net := round(q * pr - ld, 2);
    IF net < 0 THEN RAISE EXCEPTION 'Line discount is more than the line amount for %', m.name; END IF;

    IF NULLIF(it->>'purchase_item_id', '') IS NOT NULL THEN
      SELECT * INTO o FROM public.purchase_items WHERE id = (it->>'purchase_item_id')::uuid AND invoice_id = inv.id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Line of % does not belong to this bill', m.name; END IF;
      IF (it->>'purchase_item_id')::uuid = ANY (v_seen) THEN RAISE EXCEPTION 'The same line is sent twice'; END IF;
      v_seen := v_seen || o.id;
      IF o.medicine_id <> m.id THEN RAISE EXCEPTION 'The medicine of a line cannot be changed — remove the line and add the right medicine'; END IF;
      IF o.unit_factor <> pk THEN RAISE EXCEPTION 'Pack size of % cannot be changed — remove the line and add it again', m.name; END IF;
      SELECT * INTO b FROM public.medicine_batches WHERE id = o.batch_id FOR UPDATE;
      -- batch number / expiry correction (only when the batch belongs to this line alone)
      IF b.batch_no <> bn OR b.expiry <> ex THEN
        IF EXISTS (SELECT 1 FROM public.purchase_items x WHERE x.batch_id = b.id AND x.id <> o.id)
           OR EXISTS (SELECT 1 FROM public.opening_stock_items os WHERE os.batch_id = b.id) THEN
          RAISE EXCEPTION 'Batch % of % also has stock from other bills — correct it in Inventory instead', b.batch_no, m.name;
        END IF;
        IF EXISTS (SELECT 1 FROM public.medicine_batches x WHERE x.branch_id = v_branch AND x.medicine_id = m.id AND x.batch_no = bn AND x.id <> b.id) THEN
          RAISE EXCEPTION 'Batch % of % already exists — choose another batch number', bn, m.name;
        END IF;
        IF ex <> b.expiry AND ex <= v_today THEN RAISE EXCEPTION 'Expiry of % batch % must be a future date', m.name, bn; END IF;
        UPDATE public.medicine_batches SET batch_no = bn, expiry = ex WHERE id = b.id;
      END IF;
      v_dp := (q - o.qty) * pk;
      v_df := (fq - COALESCE(o.free_qty, 0)) * pk;
      -- paid layer
      SELECT * INTO l FROM public.inventory_cost_layers WHERE purchase_item_id = o.id AND layer_type = 'paid' FOR UPDATE;
      IF FOUND THEN
        IF l.remaining_qty + v_dp < 0 THEN
          RAISE EXCEPTION '% (batch %): % already sold, so the quantity cannot be less than % packs', m.name, bn, l.received_qty - l.remaining_qty, ceil((l.received_qty - l.remaining_qty) / pk);
        END IF;
        UPDATE public.inventory_cost_layers SET received_qty = q * pk, remaining_qty = remaining_qty + v_dp, unit_cost = round(net / (q * pk), 6) WHERE id = l.id;
      END IF;
      -- free layer
      SELECT * INTO l FROM public.inventory_cost_layers WHERE purchase_item_id = o.id AND layer_type = 'free' FOR UPDATE;
      IF FOUND THEN
        IF fq = 0 THEN
          IF l.remaining_qty <> l.received_qty OR public._edit_layer_used(l.id) THEN
            RAISE EXCEPTION '% (batch %): free quantity is already sold, so it cannot be removed', m.name, bn;
          END IF;
          DELETE FROM public.inventory_cost_layers WHERE id = l.id;
        ELSE
          IF l.remaining_qty + v_df < 0 THEN
            RAISE EXCEPTION '% (batch %): % free units already sold, so free quantity cannot be less than % packs', m.name, bn, l.received_qty - l.remaining_qty, ceil((l.received_qty - l.remaining_qty) / pk);
          END IF;
          UPDATE public.inventory_cost_layers SET received_qty = fq * pk, remaining_qty = remaining_qty + v_df WHERE id = l.id;
        END IF;
      ELSIF fq > 0 THEN
        INSERT INTO public.inventory_cost_layers (branch_id, medicine_id, batch_id, purchase_item_id, layer_type, received_qty, remaining_qty, unit_cost, received_at)
        VALUES (v_branch, m.id, b.id, o.id, 'free', fq * pk, fq * pk, 0, now());
      END IF;
      IF b.qty + v_dp + v_df < 0 THEN RAISE EXCEPTION '% (batch %): not enough stock left to lower the quantity', m.name, bn; END IF;
      UPDATE public.medicine_batches SET qty = qty + v_dp + v_df, mrp = COALESCE(round(v_mrp / pk, 2), mrp), tax_rate = tr,
        unit_cost = round(net / (q * pk), 4) WHERE id = b.id;
      IF v_dp + v_df <> 0 THEN
        INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
        VALUES (v_branch, m.id, b.id, 'purchase_in', v_dp + v_df, 'purchase_invoice', inv.id, auth.uid(), 'Purchase bill edited — quantity changed');
      END IF;
      IF inv.purchase_order_id IS NOT NULL AND q <> o.qty THEN
        UPDATE public.purchase_order_items SET received_qty = greatest(received_qty + (q - o.qty), 0) WHERE order_id = inv.purchase_order_id AND medicine_id = m.id;
      END IF;
      UPDATE public.purchase_items SET qty = q, base_qty = q * pk, unit_price = pr, tax_rate = tr, line_discount = ld, line_net = net,
        free_qty = CASE WHEN fq > 0 THEN fq END, free_base_qty = CASE WHEN fq > 0 THEN fq * pk END, mrp = v_mrp, hsn = NULLIF(trim(it->>'hsn'), '')
      WHERE id = o.id;
      UPDATE public.medicines SET purchase_price = round(pr / pk, 2) WHERE id = m.id;
    ELSE
      -- new line (same rules as a new purchase)
      IF ex <= v_today THEN RAISE EXCEPTION 'Batch % of % is expired', bn, m.name; END IF;
      SELECT * INTO b FROM public.medicine_batches WHERE branch_id = v_branch AND medicine_id = m.id AND batch_no = bn FOR UPDATE;
      IF FOUND THEN
        IF b.expiry <> ex THEN RAISE EXCEPTION 'Batch % of % already exists with a different expiry (%)', bn, m.name, b.expiry; END IF;
        UPDATE public.medicine_batches SET qty = qty + (q + fq) * pk, mrp = COALESCE(round(v_mrp / pk, 2), mrp), tax_rate = tr,
          unit_cost = round(net / (q * pk), 4), pack_size = pk WHERE id = b.id;
        v_bid := b.id;
      ELSE
        INSERT INTO public.medicine_batches (branch_id, medicine_id, batch_no, expiry, qty, quarantined, unit_cost, mrp, tax_rate, pack_size, pack_qty)
        VALUES (v_branch, m.id, bn, ex, (q + fq) * pk, false, round(net / (q * pk), 4), round(v_mrp / pk, 2), tr, pk, q + fq)
        RETURNING id INTO v_bid;
      END IF;
      INSERT INTO public.purchase_items (branch_id, invoice_id, medicine_id, batch_id, qty, unit_id, unit_factor, base_qty,
        unit_price, tax_rate, line_discount, line_net, free_qty, free_base_qty, mrp, hsn)
      VALUES (v_branch, inv.id, m.id, v_bid, q, NULL, pk, q * pk, pr, tr, ld, net,
        CASE WHEN fq > 0 THEN fq END, CASE WHEN fq > 0 THEN fq * pk END, v_mrp, NULLIF(trim(it->>'hsn'), ''))
      RETURNING id INTO v_pid;
      IF fq > 0 THEN
        INSERT INTO public.inventory_cost_layers (branch_id, medicine_id, batch_id, purchase_item_id, layer_type, received_qty, remaining_qty, unit_cost, received_at)
        VALUES (v_branch, m.id, v_bid, v_pid, 'free', fq * pk, fq * pk, 0, now());
      END IF;
      INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
      VALUES (v_branch, m.id, v_bid, 'purchase_in', (q + fq) * pk, 'purchase_invoice', inv.id, auth.uid(), 'Purchase bill edited — line added');
      UPDATE public.medicines SET purchase_price = round(pr / pk, 2),
        mrp = CASE WHEN mrp = 0 AND v_mrp > 0 THEN round(v_mrp / pk, 2) ELSE mrp END,
        selling_price = CASE WHEN mrp = 0 AND v_mrp > 0 THEN round(v_mrp / pk, 2) ELSE selling_price END
      WHERE id = m.id;
      IF inv.purchase_order_id IS NOT NULL THEN
        UPDATE public.purchase_order_items SET received_qty = received_qty + q WHERE order_id = inv.purchase_order_id AND medicine_id = m.id;
      END IF;
    END IF;
  END LOOP;

  IF inv.purchase_order_id IS NOT NULL THEN
    UPDATE public.purchase_orders SET status = CASE WHEN NOT EXISTS (SELECT 1 FROM public.purchase_order_items WHERE order_id = inv.purchase_order_id AND received_qty < qty)
      THEN 'received' ELSE 'partial' END, updated_by = auth.uid(), updated_at = now()
    WHERE id = inv.purchase_order_id AND status IN ('ordered', 'partial', 'received');
  END IF;

  SELECT COALESCE(sum(line_net), 0), COALESCE(sum(round(line_net * tax_rate / 100, 2)), 0) INTO sub, tx FROM public.purchase_items WHERE invoice_id = inv.id;
  tot := round(sub + tx - v_disc + v_freight + v_round, 2);
  IF tot < 0 THEN RAISE EXCEPTION 'Discount is more than the bill total'; END IF;
  IF tot < v_paid THEN RAISE EXCEPTION '₹% is already paid for this bill — the new total (₹%) cannot be less', v_paid, tot; END IF;
  IF tot < v_notes THEN RAISE EXCEPTION 'Notes of ₹% are made against this bill — the new total (₹%) cannot be less', v_notes, tot; END IF;

  UPDATE public.purchase_invoices SET distributor_id = v_dist, supplier_invoice_no = v_no, invoice_date = v_date,
    due_date = CASE WHEN p ? 'due_date' THEN NULLIF(p->>'due_date', '')::date ELSE due_date END,
    notes = CASE WHEN p ? 'notes' THEN NULLIF(trim(p->>'notes'), '') ELSE notes END,
    discount = v_disc, freight = v_freight, round_off = v_round, subtotal = sub, tax = tx, total = tot,
    edited_at = now(), edited_by = auth.uid(), edit_count = edit_count + 1
  WHERE id = inv.id;

  v_j := public._edit_ledger_settle(v_branch, ARRAY['purchase_invoice', 'purchase_invoice_edit'], inv.id, 'purchase_invoice_edit',
    'Purchase ' || v_no || ' edited',
    CASE WHEN tot > 0 THEN jsonb_build_array(jsonb_build_object('account', 'purchases', 'net', tot),
      jsonb_build_object('account', 'payables', 'party_type', 'distributor', 'party_id', v_dist, 'net', -tot)) ELSE '[]'::jsonb END);

  SELECT to_jsonb(x) || jsonb_build_object('items', (SELECT jsonb_agg(jsonb_build_object('medicine_id', medicine_id, 'batch_id', batch_id, 'qty', qty,
     'free_qty', free_qty, 'pack', unit_factor, 'price', unit_price, 'tax_rate', tax_rate, 'discount', line_discount, 'line_net', line_net, 'mrp', mrp)) FROM public.purchase_items WHERE invoice_id = inv.id))
  INTO v_after FROM public.purchase_invoices x WHERE x.id = inv.id;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data, at)
  VALUES (v_branch, auth.uid(), 'purchase_edited', 'purchase_invoice', inv.id::text, left(v_reason, 500), v_before, v_after, now());
  RETURN jsonb_build_object('id', inv.id, 'invoice_no', v_no, 'total', tot, 'old_total', inv.total, 'journal_id', v_j);
END;
$$;

-- =============================================================================
-- 3 · SALES RETURN (credit note for returned medicines)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.sales_return_edit_load(p_return uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._edit_admin(); r public.sales_returns; inv public.sales_invoices; v_factor numeric;
BEGIN
  SELECT * INTO r FROM public.sales_returns WHERE id = p_return AND branch_id = v_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Return not found'; END IF;
  SELECT * INTO inv FROM public.sales_invoices WHERE id = r.invoice_id;
  v_factor := CASE WHEN inv.subtotal > 0 THEN inv.total / inv.subtotal ELSE 1 END;
  RETURN jsonb_build_object(
    'return', to_jsonb(r) || jsonb_build_object('invoice_no', inv.invoice_no, 'invoice_date', inv.created_at,
       'customer', (SELECT name FROM public.customers WHERE id = r.customer_id)),
    'factor', v_factor,
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'sales_item_id', si.id, 'name', m.name, 'strength', m.strength, 'batch_no', b.batch_no, 'expiry', b.expiry,
        'sold', si.qty, 'unit_price', si.unit_price, 'tax_rate', si.tax_rate,
        'qty', COALESCE((SELECT sum(x.qty) FROM public.sales_return_items x WHERE x.return_id = r.id AND x.sales_item_id = si.id), 0),
        'disposition', (SELECT x.disposition FROM public.sales_return_items x WHERE x.return_id = r.id AND x.sales_item_id = si.id LIMIT 1),
        'returned_elsewhere', COALESCE((SELECT sum(x.qty) FROM public.sales_return_items x WHERE x.return_id <> r.id AND x.sales_item_id = si.id), 0),
        'batch_stock', b.qty) ORDER BY m.name)
      FROM public.sales_items si JOIN public.medicines m ON m.id = si.medicine_id JOIN public.medicine_batches b ON b.id = si.batch_id
      WHERE si.invoice_id = inv.id), '[]'::jsonb));
END;
$$;

-- Take one return line back out (stock goes out again, FIFO restored layers are consumed again).
CREATE OR REPLACE FUNCTION public._sales_return_item_undo(p_item uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE ri public.sales_return_items; r public.sales_returns; b public.medicine_batches%ROWTYPE; a record; l record; v_base numeric; m text;
  v_take numeric; v_short numeric := 0;
BEGIN
  SELECT * INTO ri FROM public.sales_return_items WHERE id = p_item FOR UPDATE;
  SELECT * INTO r FROM public.sales_returns WHERE id = ri.return_id;
  IF ri.disposition = 'restock' THEN
    v_base := COALESCE(ri.base_qty, ri.qty);
    SELECT * INTO b FROM public.medicine_batches WHERE id = ri.batch_id FOR UPDATE;
    IF b.qty < v_base THEN
      SELECT name INTO m FROM public.medicines WHERE id = ri.medicine_id;
      RAISE EXCEPTION '% (batch %): the returned stock is already sold again (in stock %, needed %), so this return line cannot be reduced', m, b.batch_no, b.qty, v_base;
    END IF;
    FOR a IN SELECT cra.qty, sa.cost_layer_id FROM public.inventory_customer_return_allocations cra
             JOIN public.inventory_sale_allocations sa ON sa.id = cra.sale_allocation_id WHERE cra.sales_return_item_id = ri.id LOOP
      SELECT remaining_qty INTO v_take FROM public.inventory_cost_layers WHERE id = a.cost_layer_id FOR UPDATE;
      v_take := least(a.qty, COALESCE(v_take, 0));
      UPDATE public.inventory_cost_layers SET remaining_qty = remaining_qty - v_take WHERE id = a.cost_layer_id;
      v_short := v_short + (a.qty - v_take);
    END LOOP;
    -- the restored units were sold again from that layer: take the rest from the batch's other layers (oldest first)
    FOR l IN SELECT id, remaining_qty FROM public.inventory_cost_layers WHERE batch_id = ri.batch_id AND remaining_qty > 0
             ORDER BY received_at, created_at, id FOR UPDATE LOOP
      EXIT WHEN v_short <= 0;
      v_take := least(v_short, l.remaining_qty);
      UPDATE public.inventory_cost_layers SET remaining_qty = remaining_qty - v_take WHERE id = l.id;
      v_short := v_short - v_take;
    END LOOP;
    DELETE FROM public.inventory_customer_return_allocations WHERE sales_return_item_id = ri.id;
    UPDATE public.medicine_batches SET qty = qty - v_base WHERE id = b.id;
    INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
    VALUES (ri.branch_id, ri.medicine_id, ri.batch_id, 'return_in', -v_base, 'sales_return', r.id, auth.uid(), 'Return ' || r.return_no || ' edited — line taken off');
  END IF;
  DELETE FROM public.sales_return_items WHERE id = ri.id;
END;
$$;
REVOKE ALL ON FUNCTION public._sales_return_item_undo(uuid) FROM PUBLIC, anon, authenticated;

-- p: { items:[{sales_item_id, qty, disposition}], refund_method, refund_type, reason, reason_code, edit_reason, delete }
CREATE OR REPLACE FUNCTION public.sales_return_edit(p_return uuid, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._edit_admin();
  r public.sales_returns; inv public.sales_invoices; si public.sales_items;
  v_reason text := NULLIF(trim(COALESCE(p->>'edit_reason', '')), '');
  v_delete boolean := COALESCE((p->>'delete')::boolean, false);
  v_items jsonb := COALESCE(p->'items', '[]'::jsonb);
  v_method text; v_type text; v_code text; v_text text;
  ri record; it jsonb; a record;
  rq numeric; done numeric; v_disp text; v_factor numeric; v_amount numeric; v_base numeric; v_left numeric; v_take numeric; v_avail numeric; v_rid uuid;
  v_total numeric; v_tax numeric; v_before jsonb; v_after jsonb; v_j uuid;
BEGIN
  IF v_reason IS NULL THEN RAISE EXCEPTION 'Write why this return is being %', CASE WHEN v_delete THEN 'deleted' ELSE 'edited' END; END IF;
  SELECT * INTO r FROM public.sales_returns WHERE id = p_return AND branch_id = v_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Return not found'; END IF;
  SELECT * INTO inv FROM public.sales_invoices WHERE id = r.invoice_id FOR UPDATE;
  v_factor := CASE WHEN inv.subtotal > 0 THEN inv.total / inv.subtotal ELSE 1 END;
  v_method := COALESCE(NULLIF(p->>'refund_method', ''), r.refund_method);
  v_type := COALESCE(NULLIF(p->>'refund_type', ''), r.refund_type, 'refund');
  v_code := COALESCE(NULLIF(p->>'reason_code', ''), r.reason_code, 'other');
  v_text := COALESCE(NULLIF(trim(COALESCE(p->>'reason', '')), ''), r.reason);
  IF v_method NOT IN ('cash', 'upi') THEN RAISE EXCEPTION 'Refund method must be Cash or UPI'; END IF;
  IF v_type NOT IN ('refund', 'exchange') THEN RAISE EXCEPTION 'Refund type must be Refund or Exchange'; END IF;
  IF v_code NOT IN ('wrong_medicine','adverse_reaction','expired','damaged','doctor_changed','not_needed','other') THEN RAISE EXCEPTION 'Choose a return reason'; END IF;
  IF NOT v_delete AND (jsonb_typeof(v_items) <> 'array' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e WHERE COALESCE(NULLIF(e->>'qty', '')::numeric, 0) > 0)) THEN
    RAISE EXCEPTION 'Keep at least one medicine on the return — or delete the whole return';
  END IF;

  SELECT to_jsonb(r) || jsonb_build_object('items', (SELECT jsonb_agg(jsonb_build_object('sales_item_id', sales_item_id, 'qty', qty, 'disposition', disposition, 'line_total', line_total)) FROM public.sales_return_items WHERE return_id = r.id))
  INTO v_before;

  -- 1) take off lines that are removed or changed
  FOR ri IN SELECT * FROM public.sales_return_items WHERE return_id = r.id LOOP
    SELECT e INTO it FROM jsonb_array_elements(v_items) e WHERE e->>'sales_item_id' = ri.sales_item_id::text LIMIT 1;
    IF NOT v_delete AND it IS NOT NULL AND round(COALESCE(NULLIF(it->>'qty', '')::numeric, 0), 3) = ri.qty
       AND COALESCE(NULLIF(it->>'disposition', ''), ri.disposition) = ri.disposition THEN
      CONTINUE;
    END IF;
    PERFORM public._sales_return_item_undo(ri.id);
  END LOOP;

  -- 2) add new / changed lines (same rules as a new return)
  IF NOT v_delete THEN
    FOR it IN SELECT value FROM jsonb_array_elements(v_items) LOOP
      rq := round(COALESCE(NULLIF(it->>'qty', '')::numeric, 0), 3);
      CONTINUE WHEN rq <= 0;
      SELECT * INTO si FROM public.sales_items WHERE id = NULLIF(it->>'sales_item_id', '')::uuid AND invoice_id = inv.id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Item does not belong to bill %', inv.invoice_no; END IF;
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.sales_return_items WHERE return_id = r.id AND sales_item_id = si.id);
      SELECT COALESCE(sum(qty), 0) INTO done FROM public.sales_return_items WHERE sales_item_id = si.id;
      IF done + rq > si.qty THEN RAISE EXCEPTION 'Cannot return more than sold. Sold %, already returned %', si.qty, done; END IF;
      v_disp := COALESCE(NULLIF(it->>'disposition', ''), 'restock');
      IF v_disp NOT IN ('restock', 'damaged') THEN RAISE EXCEPTION 'Invalid item condition'; END IF;
      v_amount := round(si.unit_price * rq * v_factor, 2);
      IF v_amount <= 0 THEN RAISE EXCEPTION 'Return amount must be positive'; END IF;
      v_base := rq * COALESCE(si.base_qty / NULLIF(si.qty, 0), si.unit_factor, 1);
      INSERT INTO public.sales_return_items (branch_id, return_id, sales_item_id, medicine_id, batch_id, qty, base_qty, disposition, line_total)
      VALUES (v_branch, r.id, si.id, si.medicine_id, si.batch_id, rq, v_base, v_disp, v_amount) RETURNING id INTO v_rid;
      IF v_disp = 'restock' THEN
        UPDATE public.medicine_batches SET qty = qty + v_base WHERE id = si.batch_id;
        v_left := v_base;
        FOR a IN SELECT sa.id, sa.cost_layer_id, sa.qty, sa.unit_cost,
                        COALESCE((SELECT sum(c.qty) FROM public.inventory_customer_return_allocations c WHERE c.sale_allocation_id = sa.id), 0) AS restored
                 FROM public.inventory_sale_allocations sa WHERE sa.sales_item_id = si.id ORDER BY sa.created_at, sa.id FOR UPDATE LOOP
          EXIT WHEN v_left <= 0;
          v_avail := a.qty - a.restored;
          CONTINUE WHEN v_avail <= 0;
          v_take := least(v_left, v_avail);
          UPDATE public.inventory_cost_layers SET remaining_qty = remaining_qty + v_take WHERE id = a.cost_layer_id;
          INSERT INTO public.inventory_customer_return_allocations (branch_id, sales_return_item_id, sale_allocation_id, qty, unit_cost, restored_cost)
          VALUES (v_branch, v_rid, a.id, v_take, a.unit_cost, CASE WHEN a.unit_cost IS NULL THEN NULL ELSE round(v_take * a.unit_cost, 6) END);
          v_left := v_left - v_take;
        END LOOP;
        IF v_left > 0 THEN RAISE EXCEPTION 'Original stock record is short for this return (base quantity %)', v_left; END IF;
        INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
        VALUES (v_branch, si.medicine_id, si.batch_id, 'return_in', v_base, 'sales_return', r.id, auth.uid(), 'Return ' || r.return_no || ' edited');
      END IF;
    END LOOP;
  END IF;

  SELECT COALESCE(sum(x.line_total), 0),
         COALESCE(sum(CASE WHEN 100 + s.tax_rate > 0 THEN round(x.line_total * s.tax_rate / (100 + s.tax_rate), 2) ELSE 0 END), 0)
    INTO v_total, v_tax
  FROM public.sales_return_items x JOIN public.sales_items s ON s.id = x.sales_item_id WHERE x.return_id = r.id;

  UPDATE public.sales_returns SET total = v_total, tax = v_tax, refund_method = v_method, refund_type = v_type, reason_code = v_code,
    reason = v_text, edited_at = now(), edited_by = auth.uid(), edit_count = edit_count + 1
  WHERE id = r.id;

  v_j := public._edit_ledger_settle(v_branch, ARRAY['sales_return', 'sales_return_edit'], r.id, 'sales_return_edit',
    'Return ' || r.return_no || CASE WHEN v_delete THEN ' deleted' ELSE ' edited' END,
    CASE WHEN v_total > 0 THEN jsonb_build_array(jsonb_build_object('account', 'sales_returns', 'net', v_total),
      jsonb_build_object('account', v_method, 'net', -v_total)) ELSE '[]'::jsonb END);

  IF v_delete THEN
    DELETE FROM public.sales_returns WHERE id = r.id;
    INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data)
    VALUES (v_branch, auth.uid(), 'sales_return_deleted', 'sales_return', r.id::text, left(v_reason, 500), v_before, NULL);
    RETURN jsonb_build_object('id', r.id, 'return_no', r.return_no, 'deleted', true, 'old_total', r.total);
  END IF;
  SELECT to_jsonb(x) || jsonb_build_object('items', (SELECT jsonb_agg(jsonb_build_object('sales_item_id', sales_item_id, 'qty', qty, 'disposition', disposition, 'line_total', line_total)) FROM public.sales_return_items WHERE return_id = r.id))
    INTO v_after FROM public.sales_returns x WHERE x.id = r.id;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data)
  VALUES (v_branch, auth.uid(), 'sales_return_edited', 'sales_return', r.id::text, left(v_reason, 500), v_before, v_after);
  RETURN jsonb_build_object('id', r.id, 'return_no', r.return_no, 'total', v_total, 'old_total', r.total, 'deleted', false);
END;
$$;

-- =============================================================================
-- 4 · PURCHASE RETURN (debit note for goods sent back)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.purchase_return_edit_load(p_return uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._edit_admin(); r public.purchase_returns; inv public.purchase_invoices;
BEGIN
  SELECT * INTO r FROM public.purchase_returns WHERE id = p_return AND branch_id = v_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase return not found'; END IF;
  SELECT * INTO inv FROM public.purchase_invoices WHERE id = r.purchase_invoice_id;
  RETURN jsonb_build_object(
    'return', to_jsonb(r) || jsonb_build_object('invoice_no', inv.supplier_invoice_no, 'purchase_no', inv.purchase_no,
       'distributor', (SELECT name FROM public.distributors WHERE id = r.distributor_id)),
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'purchase_item_id', pi.id, 'name', m.name, 'strength', m.strength, 'batch_no', b.batch_no, 'expiry', b.expiry,
        'purchased', pi.qty, 'pack', pi.unit_factor, 'unit_value', round(pi.line_net / pi.qty * (1 + pi.tax_rate / 100), 4),
        'qty', COALESCE((SELECT sum(x.qty) FROM public.purchase_return_items x WHERE x.purchase_return_id = r.id AND x.purchase_item_id = pi.id), 0),
        'returned_elsewhere', COALESCE((SELECT sum(x.qty) FROM public.purchase_return_items x WHERE x.purchase_return_id <> r.id AND x.purchase_item_id = pi.id), 0),
        'batch_stock', b.qty) ORDER BY m.name)
      FROM public.purchase_items pi JOIN public.medicines m ON m.id = pi.medicine_id JOIN public.medicine_batches b ON b.id = pi.batch_id
      WHERE pi.invoice_id = inv.id), '[]'::jsonb));
END;
$$;

-- p: { items:[{purchase_item_id, qty}], reason, reason_code, edit_reason, delete }
CREATE OR REPLACE FUNCTION public.purchase_return_edit(p_return uuid, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._edit_admin();
  r public.purchase_returns; pi public.purchase_items; b public.medicine_batches%ROWTYPE;
  v_reason text := NULLIF(trim(COALESCE(p->>'edit_reason', '')), '');
  v_delete boolean := COALESCE((p->>'delete')::boolean, false);
  v_items jsonb := COALESCE(p->'items', '[]'::jsonb);
  v_code text; v_text text; ri record; it jsonb; a record; m text;
  rq numeric; v_returned numeric; v_base numeric; v_value numeric; v_total numeric; v_before jsonb; v_after jsonb; v_j uuid;
BEGIN
  IF v_reason IS NULL THEN RAISE EXCEPTION 'Write why this purchase return is being %', CASE WHEN v_delete THEN 'deleted' ELSE 'edited' END; END IF;
  SELECT * INTO r FROM public.purchase_returns WHERE id = p_return AND branch_id = v_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase return not found'; END IF;
  PERFORM 1 FROM public.purchase_invoices WHERE id = r.purchase_invoice_id FOR UPDATE;
  v_code := COALESCE(NULLIF(p->>'reason_code', ''), r.reason_code, 'other');
  v_text := COALESCE(NULLIF(trim(COALESCE(p->>'reason', '')), ''), r.reason);
  IF v_code NOT IN ('expired','damaged','wrong_item','excess','recall','other') THEN RAISE EXCEPTION 'Choose a return reason'; END IF;
  IF NOT v_delete AND (jsonb_typeof(v_items) <> 'array' OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_items) e WHERE COALESCE(NULLIF(e->>'qty', '')::numeric, 0) > 0)) THEN
    RAISE EXCEPTION 'Keep at least one medicine on the return — or delete the whole return';
  END IF;
  SELECT to_jsonb(r) || jsonb_build_object('items', (SELECT jsonb_agg(jsonb_build_object('purchase_item_id', purchase_item_id, 'qty', qty, 'line_value', line_value)) FROM public.purchase_return_items WHERE purchase_return_id = r.id))
  INTO v_before;

  -- 1) put back lines that are removed or changed
  FOR ri IN SELECT * FROM public.purchase_return_items WHERE purchase_return_id = r.id LOOP
    SELECT e INTO it FROM jsonb_array_elements(v_items) e WHERE e->>'purchase_item_id' = ri.purchase_item_id::text LIMIT 1;
    CONTINUE WHEN NOT v_delete AND it IS NOT NULL AND round(COALESCE(NULLIF(it->>'qty', '')::numeric, 0), 3) = ri.qty;
    FOR a IN SELECT * FROM public.inventory_purchase_return_allocations WHERE purchase_return_item_id = ri.id LOOP
      UPDATE public.inventory_cost_layers SET remaining_qty = least(remaining_qty + a.qty, received_qty) WHERE id = a.cost_layer_id;
    END LOOP;
    DELETE FROM public.inventory_purchase_return_allocations WHERE purchase_return_item_id = ri.id;
    UPDATE public.medicine_batches SET qty = qty + ri.base_qty WHERE id = ri.batch_id;
    INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
    VALUES (v_branch, ri.medicine_id, ri.batch_id, 'return_out', ri.base_qty, 'purchase_return', r.id, auth.uid(), 'Supplier return ' || r.return_no || ' edited — line taken off');
    DELETE FROM public.purchase_return_items WHERE id = ri.id;
  END LOOP;

  -- 2) new / changed lines
  IF NOT v_delete THEN
    FOR it IN SELECT value FROM jsonb_array_elements(v_items) LOOP
      rq := round(COALESCE(NULLIF(it->>'qty', '')::numeric, 0), 3);
      CONTINUE WHEN rq <= 0;
      SELECT * INTO pi FROM public.purchase_items WHERE id = NULLIF(it->>'purchase_item_id', '')::uuid AND invoice_id = r.purchase_invoice_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Purchase item not found in this bill'; END IF;
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.purchase_return_items WHERE purchase_return_id = r.id AND purchase_item_id = pi.id);
      SELECT name INTO m FROM public.medicines WHERE id = pi.medicine_id;
      SELECT COALESCE(sum(qty), 0) INTO v_returned FROM public.purchase_return_items WHERE purchase_item_id = pi.id;
      IF rq > pi.qty - v_returned THEN RAISE EXCEPTION '%: return quantity is more than the purchased quantity left (%)', m, pi.qty - v_returned; END IF;
      v_base := rq * pi.unit_factor;
      SELECT * INTO b FROM public.medicine_batches WHERE id = pi.batch_id FOR UPDATE;
      IF b.qty < v_base THEN RAISE EXCEPTION '% batch %: only % in stock, needed %', m, b.batch_no, b.qty, v_base; END IF;
      v_value := round(((pi.line_net / pi.qty) * rq) * (1 + pi.tax_rate / 100), 2);
      UPDATE public.medicine_batches SET qty = qty - v_base WHERE id = b.id;
      INSERT INTO public.purchase_return_items (branch_id, purchase_return_id, purchase_item_id, medicine_id, batch_id, qty, unit_factor, base_qty, unit_price, line_value)
      VALUES (v_branch, r.id, pi.id, pi.medicine_id, pi.batch_id, rq, pi.unit_factor, v_base, pi.unit_price, v_value);
      INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
      VALUES (v_branch, pi.medicine_id, pi.batch_id, 'return_out', -v_base, 'purchase_return', r.id, auth.uid(), 'Supplier return ' || r.return_no || ' edited');
    END LOOP;
  END IF;

  SELECT COALESCE(round(sum(line_value), 2), 0) INTO v_total FROM public.purchase_return_items WHERE purchase_return_id = r.id;
  UPDATE public.purchase_returns SET total_value = v_total, reason_code = v_code, reason = v_text,
    edited_at = now(), edited_by = auth.uid(), edit_count = edit_count + 1
  WHERE id = r.id;

  v_j := public._edit_ledger_settle(v_branch, ARRAY['purchase_return', 'purchase_return_edit'], r.id, 'purchase_return_edit',
    'Supplier return ' || r.return_no || CASE WHEN v_delete THEN ' deleted' ELSE ' edited' END,
    CASE WHEN v_total > 0 THEN jsonb_build_array(jsonb_build_object('account', 'payables', 'party_type', 'distributor', 'party_id', r.distributor_id, 'net', v_total),
      jsonb_build_object('account', 'purchase_returns', 'net', -v_total)) ELSE '[]'::jsonb END);

  IF v_delete THEN
    DELETE FROM public.purchase_returns WHERE id = r.id;
    INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data, at)
    VALUES (v_branch, auth.uid(), 'purchase_return_deleted', 'purchase_return', r.id::text, left(v_reason, 500), v_before, NULL, now());
    RETURN jsonb_build_object('id', r.id, 'return_no', r.return_no, 'deleted', true, 'old_total', r.total_value);
  END IF;
  SELECT to_jsonb(x) || jsonb_build_object('items', (SELECT jsonb_agg(jsonb_build_object('purchase_item_id', purchase_item_id, 'qty', qty, 'line_value', line_value)) FROM public.purchase_return_items WHERE purchase_return_id = r.id))
    INTO v_after FROM public.purchase_returns x WHERE x.id = r.id;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data, at)
  VALUES (v_branch, auth.uid(), 'purchase_return_edited', 'purchase_return', r.id::text, left(v_reason, 500), v_before, v_after, now());
  RETURN jsonb_build_object('id', r.id, 'return_no', r.return_no, 'total', v_total, 'old_total', r.total_value, 'deleted', false);
END;
$$;

-- ---------------------------------------------------------------- grants
REVOKE ALL ON FUNCTION public.sale_edit_load(uuid), public.sale_edit_batches(uuid, uuid), public.edit_medicine_search(text, boolean),
  public.sale_edit(uuid, jsonb), public.purchase_edit_load(uuid), public.purchase_edit(uuid, jsonb),
  public.sales_return_edit_load(uuid), public.sales_return_edit(uuid, jsonb),
  public.purchase_return_edit_load(uuid), public.purchase_return_edit(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sale_edit_load(uuid), public.sale_edit_batches(uuid, uuid), public.edit_medicine_search(text, boolean),
  public.sale_edit(uuid, jsonb), public.purchase_edit_load(uuid), public.purchase_edit(uuid, jsonb),
  public.sales_return_edit_load(uuid), public.sales_return_edit(uuid, jsonb),
  public.purchase_return_edit_load(uuid), public.purchase_return_edit(uuid, jsonb) TO authenticated;

-- Check: every row should say true
SELECT 'admin edit functions' AS check_name,
  ((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
    AND p.proname IN ('sale_edit', 'purchase_edit', 'sales_return_edit', 'purchase_return_edit', 'sale_edit_load', 'purchase_edit_load',
                      'sales_return_edit_load', 'purchase_return_edit_load', 'sale_edit_batches', 'edit_medicine_search')) = 10)::text AS result
UNION ALL
SELECT 'edited columns on bills and returns',
  ((SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'edit_count'
    AND table_name IN ('sales_invoices', 'purchase_invoices', 'sales_returns', 'purchase_returns')) = 4)::text;
