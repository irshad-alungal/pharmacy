-- =============================================================================
-- 0051 · Version 96
--   1. billing_mrp_search(p_mrp)            — Billing → MRP Search: every medicine with that MRP
--                                             (unit MRP, pack/strip MRP, or the medicine's MRP).
--   2. billing_purchase_history(p_medicine, p_batch)
--                                           — Billing → 👁 on a row: every purchase entry and initial-stock
--                                             entry of the medicine (distributor, bill no., date, row no. in the
--                                             bill, qty, rate, discount, GST, cost, MRP). The billed batch first.
--                                             Rates, discounts and costs only for Admin.
--   3. opening_stock_get_draft()            — now also returns, per row, the stock left now and the units
--                                             already sold / used (for the Excel export).
--      opening_stock_bulk_update(p)         — Initial stock: save only the rows that changed (from the edit
--                                             screen or from an Excel sheet), add new rows, remove rows.
--                                             The only stock rule: the new qty may not be less than what is
--                                             already sold / used from that batch. Audited.
-- Run after 0050. Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1 · MRP search
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.billing_mrp_search(p_mrp numeric, p_limit integer DEFAULT 300)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._billing_assert_staff();
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_x numeric := round(p_mrp, 2);
BEGIN
  IF v_x IS NULL OR v_x <= 0 THEN RAISE EXCEPTION 'Enter the MRP'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(r ORDER BY (r->>'stock')::numeric <= 0, lower(r->>'name')) FROM (
    SELECT jsonb_build_object(
      'id', m.id, 'name', m.name, 'strength', m.strength, 'brand', m.brand, 'generic_name', m.generic_name, 'barcode', m.barcode,
      'mrp', m.mrp, 'selling_price', m.selling_price, 'shelf_location', m.shelf_location, 'tax_rate', m.tax_rate,
      'need_doctor_sheet', m.need_doctor_sheet, 'dosage_form', m.dosage_form,
      'discount_percentage', m.discount_percentage, 'discount_amount', m.discount_amount,
      'stock', COALESCE((SELECT sum(b.qty) FROM public.medicine_batches b WHERE b.medicine_id = m.id AND b.branch_id = v_branch
                          AND b.qty > 0 AND NOT COALESCE(b.quarantined, false) AND b.expiry > v_today), 0),
      'batches', COALESCE((SELECT jsonb_agg(jsonb_build_object('batch_no', b.batch_no, 'expiry', b.expiry, 'qty', b.qty,
                    'mrp', b.mrp, 'pack', COALESCE(b.pack_size, 1), 'pack_mrp', round(b.mrp * COALESCE(b.pack_size, 1), 2),
                    'match', abs(b.mrp - v_x) < 0.005 OR abs(b.mrp * COALESCE(b.pack_size, 1) - v_x) <= 0.05)
                  ORDER BY b.expiry)
                FROM public.medicine_batches b WHERE b.medicine_id = m.id AND b.branch_id = v_branch
                  AND b.qty > 0 AND NOT COALESCE(b.quarantined, false) AND b.expiry > v_today), '[]'::jsonb),
      'match', CASE
        WHEN EXISTS (SELECT 1 FROM public.medicine_batches b WHERE b.medicine_id = m.id AND b.branch_id = v_branch AND b.qty > 0
                      AND abs(b.mrp - v_x) < 0.005) THEN 'unit'
        WHEN EXISTS (SELECT 1 FROM public.medicine_batches b WHERE b.medicine_id = m.id AND b.branch_id = v_branch AND b.qty > 0
                      AND abs(b.mrp * COALESCE(b.pack_size, 1) - v_x) <= 0.05) THEN 'pack'
        ELSE 'medicine' END) AS r
    FROM public.medicines m
    WHERE m.branch_id = v_branch AND m.active
      AND (abs(COALESCE(m.mrp, 0) - v_x) < 0.005
           OR EXISTS (SELECT 1 FROM public.medicine_batches b WHERE b.medicine_id = m.id AND b.branch_id = v_branch AND b.qty > 0
                        AND (abs(b.mrp - v_x) < 0.005 OR abs(b.mrp * COALESCE(b.pack_size, 1) - v_x) <= 0.05)))
    ORDER BY lower(m.name)
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 300), 1), 500)
  ) s), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.billing_mrp_search(numeric, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_mrp_search(numeric, integer) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2 · Purchase history of a medicine (billing row 👁)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.billing_purchase_history(p_medicine uuid, p_batch uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._billing_assert_staff();
  v_admin boolean := COALESCE(public.my_role(), '') IN ('super_admin', 'admin');
  m public.medicines; v_rows jsonb;
BEGIN
  SELECT * INTO m FROM public.medicines WHERE id = p_medicine AND branch_id = v_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Medicine not found'; END IF;

  WITH bills AS (
    SELECT DISTINCT pi.invoice_id FROM public.purchase_items pi WHERE pi.medicine_id = m.id AND pi.branch_id = v_branch
  ), rowno AS (   -- row number of each line as shown on the purchase bill (same order as the bill view)
    SELECT x.id, row_number() OVER (PARTITION BY x.invoice_id ORDER BY mm.name, x.id) AS n
    FROM public.purchase_items x JOIN public.medicines mm ON mm.id = x.medicine_id
    WHERE x.invoice_id IN (SELECT invoice_id FROM bills)
  ), e AS (
    SELECT 'purchase'::text AS kind, pv.id AS ref_id, pv.purchase_no, pv.supplier_invoice_no AS bill_no, pv.invoice_date AS bill_date,
           pv.created_at AS entered_at, d.name AS distributor, rn.n AS row_no, pv.status,
           b.id AS batch_id, b.batch_no, b.expiry, b.qty AS stock_now,
           COALESCE(pi.unit_factor, 1) AS pack, pi.qty AS qty_packs, COALESCE(pi.free_qty, 0) AS free_packs,
           pi.base_qty + COALESCE(pi.free_base_qty, 0) AS units,
           pi.unit_price AS rate, pi.line_discount AS disc_amt,
           CASE WHEN pi.qty * pi.unit_price > 0 THEN round(pi.line_discount / (pi.qty * pi.unit_price) * 100, 2) END AS disc_pct,
           pi.tax_rate AS gst, pi.line_net AS net,
           pi.mrp AS mrp_pack, round(COALESCE(pi.mrp / NULLIF(pi.unit_factor, 0), b.mrp), 4) AS mrp_unit,
           round(pi.line_net / NULLIF(pi.base_qty + COALESCE(pi.free_base_qty, 0), 0), 4) AS cost_unit
    FROM public.purchase_items pi
    JOIN public.purchase_invoices pv ON pv.id = pi.invoice_id
    LEFT JOIN public.distributors d ON d.id = pv.distributor_id
    LEFT JOIN public.medicine_batches b ON b.id = pi.batch_id
    LEFT JOIN rowno rn ON rn.id = pi.id
    WHERE pi.medicine_id = m.id AND pi.branch_id = v_branch
    UNION ALL
    SELECT 'opening', s.id, NULL, 'Initial stock', (COALESCE(s.submitted_at, i.created_at) AT TIME ZONE 'Asia/Kolkata')::date,
           COALESCE(s.submitted_at, i.created_at), d.name, NULL, s.status,
           b.id, i.batch_no, i.expiry, b.qty,
           COALESCE(i.pack_size, 1), round(i.qty / NULLIF(i.pack_size, 0), 3), 0, i.qty,
           i.prate, NULL, NULL, i.tax_rate, round(i.prate / NULLIF(i.pack_size, 0) * i.qty, 2),
           i.srate, COALESCE(i.urate, i.mrp), round(i.prate / NULLIF(i.pack_size, 0), 4)
    FROM public.opening_stock_items i
    JOIN public.opening_stock_sessions s ON s.id = i.session_id
    LEFT JOIN public.distributors d ON d.id = i.distributor_id
    LEFT JOIN public.medicine_batches b ON b.id = i.batch_id
    WHERE i.medicine_id = m.id AND i.branch_id = v_branch AND s.status = 'submitted'
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'kind', kind, 'ref_id', ref_id, 'purchase_no', purchase_no, 'bill_no', bill_no, 'bill_date', bill_date, 'entered_at', entered_at,
      'distributor', distributor, 'row_no', row_no, 'cancelled', status = 'cancelled',
      'batch_id', batch_id, 'batch_no', batch_no, 'expiry', expiry, 'stock_now', stock_now, 'current', batch_id IS NOT DISTINCT FROM p_batch AND p_batch IS NOT NULL,
      'pack', pack, 'qty_packs', qty_packs, 'free_packs', free_packs, 'units', units, 'gst', gst, 'mrp_pack', mrp_pack, 'mrp_unit', mrp_unit,
      'rate', CASE WHEN v_admin THEN rate END, 'disc_amt', CASE WHEN v_admin THEN disc_amt END, 'disc_pct', CASE WHEN v_admin THEN disc_pct END,
      'net', CASE WHEN v_admin THEN net END, 'cost_unit', CASE WHEN v_admin THEN cost_unit END)
    ORDER BY (batch_id IS NOT DISTINCT FROM p_batch AND p_batch IS NOT NULL) DESC, entered_at DESC, row_no), '[]'::jsonb)
  INTO v_rows FROM e;

  RETURN jsonb_build_object('admin', v_admin,
    'medicine', jsonb_build_object('id', m.id, 'name', m.name, 'strength', m.strength, 'mrp', m.mrp, 'tax_rate', m.tax_rate,
      'purchase_price', CASE WHEN v_admin THEN m.purchase_price END,
      'stock', COALESCE((SELECT sum(qty) FROM public.medicine_batches WHERE medicine_id = m.id AND branch_id = v_branch AND qty > 0), 0)),
    'entries', v_rows);
END;
$$;
REVOKE ALL ON FUNCTION public.billing_purchase_history(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_purchase_history(uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3a · Initial stock rows now also show what is left and what is sold / used
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.opening_stock_get_draft()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public.my_branch_id(); v_session public.opening_stock_sessions%rowtype; v_items jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF coalesce(public.my_role(),'') NOT IN ('super_admin','admin') THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF NOT coalesce(app.session_ok(),false) THEN RAISE EXCEPTION 'An active work session is required'; END IF;
  SELECT * INTO v_session FROM public.opening_stock_sessions WHERE branch_id = v_branch;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'medicine_id',i.medicine_id,'medicine_name',m.name,'strength',m.strength,
    'batch_no',i.batch_no,'expiry',i.expiry,'qty',i.qty,'unit_cost',i.unit_cost,'mrp',i.mrp,'selling_price',i.selling_price,
    'serial_no',i.serial_no,'pack_size',i.pack_size,'pack_qty',i.pack_qty,'srate',i.srate,'prate',i.prate,'urate',i.urate,'batch_id',i.batch_id,
    'tax_rate', COALESCE(i.tax_rate, b.tax_rate), 'distributor_id', i.distributor_id, 'distributor_name', d.name,
    'stock_now', b.qty,
    'used', CASE WHEN b.id IS NULL THEN 0 ELSE GREATEST(0, i.qty - b.qty) END
  ) ORDER BY i.serial_no NULLS LAST, m.name, i.batch_no), '[]'::jsonb)
  INTO v_items
  FROM public.opening_stock_items i
  JOIN public.medicines m ON m.id = i.medicine_id
  LEFT JOIN public.medicine_batches b ON b.id = i.batch_id
  LEFT JOIN public.distributors d ON d.id = i.distributor_id
  WHERE i.session_id = v_session.id AND i.branch_id = v_branch;
  RETURN jsonb_build_object('id',v_session.id,'status',v_session.status,'notes',v_session.notes,'created_at',v_session.created_at,
    'updated_at',v_session.updated_at,'submitted_at',v_session.submitted_at,'items',v_items);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3b · Bulk update of submitted initial stock (only changed rows are sent)
-- p: { reason, notes?, rows:[{ item_id?, medicine_id, batch_no, expiry, pack_size, qty (total units), srate, prate, urate?,
--                              tax_rate, serial_no?, distributor_id?, distributor_name? }], remove:[item_id, …] }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._opening_remove_item(p_item uuid, p_why text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE o public.opening_stock_items; b public.medicine_batches; v_name text;
BEGIN
  SELECT * INTO o FROM public.opening_stock_items WHERE id = p_item FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT name INTO v_name FROM public.medicines WHERE id = o.medicine_id;
  IF o.batch_id IS NOT NULL THEN
    SELECT * INTO b FROM public.medicine_batches WHERE id = o.batch_id FOR UPDATE;
    IF public._opening_batch_used(b.id) OR EXISTS (SELECT 1 FROM public.inventory_cost_layers l WHERE l.batch_id = b.id
         AND (l.layer_type NOT IN ('opening_stock', 'adjustment') OR l.remaining_qty <> l.received_qty)) THEN
      RAISE EXCEPTION '% (batch %): this stock is already sold or used, so the row cannot be %. You can still change its qty (not below what is sold), rates, expiry and batch no.',
        v_name, b.batch_no, p_why;
    END IF;
    BEGIN
      DELETE FROM public.inventory_adjustment_allocations WHERE cost_layer_id IN (SELECT id FROM public.inventory_cost_layers WHERE batch_id = b.id);
      DELETE FROM public.inventory_cost_layers WHERE batch_id = b.id;
      DELETE FROM public.stock_movements WHERE batch_id = b.id;
      UPDATE public.opening_stock_items SET batch_id = NULL WHERE id = o.id;
      DELETE FROM public.medicine_batches WHERE id = b.id;
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE EXCEPTION '% (batch %) is held in a bill or another record, so the row cannot be % now', v_name, b.batch_no, p_why;
    END;
  END IF;
  DELETE FROM public.opening_stock_items WHERE id = o.id;
END;
$$;
REVOKE ALL ON FUNCTION public._opening_remove_item(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.opening_stock_bulk_update(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._edit_admin();
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_session public.opening_stock_sessions%ROWTYPE;
  v_reason text := NULLIF(trim(COALESCE(p->>'reason', '')), '');
  v_rows jsonb := COALESCE(p->'rows', '[]'::jsonb);
  v_remove jsonb := COALESCE(p->'remove', '[]'::jsonb);
  o public.opening_stock_items; x jsonb; b public.medicine_batches; v_name text; v_n int := 0;
  v_med uuid; v_pack numeric; v_total numeric; v_srate numeric; v_prate numeric; v_urate numeric; v_gst numeric; v_bn text; v_ex date; v_dist uuid;
  v_delta numeric; v_item uuid; v_used numeric; v_added int := 0; v_removed int := 0; v_changed int := 0;
  v_log jsonb := '[]'::jsonb; v_old jsonb;
BEGIN
  IF v_reason IS NULL THEN RAISE EXCEPTION 'Write the reason for changing the initial stock'; END IF;
  SELECT * INTO v_session FROM public.opening_stock_sessions WHERE branch_id = v_branch FOR UPDATE;
  IF NOT FOUND OR v_session.status <> 'submitted' THEN RAISE EXCEPTION 'Initial stock is not submitted yet — change the draft instead'; END IF;
  IF jsonb_typeof(v_rows) <> 'array' OR jsonb_typeof(v_remove) <> 'array' THEN RAISE EXCEPTION 'Nothing to save'; END IF;
  IF jsonb_array_length(v_rows) + jsonb_array_length(v_remove) = 0 THEN RAISE EXCEPTION 'No changes to save'; END IF;
  IF jsonb_array_length(v_rows) > 5000 THEN RAISE EXCEPTION 'Up to 5,000 changed rows at a time'; END IF;

  -- validate every row first (row number = position in the list sent, as shown to the user)
  FOR x IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
    v_n := v_n + 1;
    v_pack := COALESCE(NULLIF(x->>'pack_size', '')::numeric, 0);
    v_total := COALESCE(NULLIF(x->>'qty', '')::numeric, 0);
    v_srate := COALESCE(NULLIF(x->>'srate', '')::numeric, -1);
    v_prate := COALESCE(NULLIF(x->>'prate', '')::numeric, -1);
    v_urate := COALESCE(NULLIF(x->>'urate', '')::numeric, CASE WHEN v_pack > 0 THEN v_srate / v_pack END);
    v_gst := NULLIF(x->>'tax_rate', '')::numeric;
    SELECT name INTO v_name FROM public.medicines WHERE id = NULLIF(x->>'medicine_id', '')::uuid AND branch_id = v_branch;
    IF NOT FOUND THEN RAISE EXCEPTION 'Row %: medicine missing or outside this branch', COALESCE(x->>'row', v_n::text); END IF;
    IF v_pack <= 0 OR v_total <= 0 OR trim(COALESCE(x->>'batch_no', '')) = '' OR NULLIF(x->>'expiry', '') IS NULL
       OR v_srate < 0 OR v_prate < 0 OR v_urate < 0 OR abs(v_urate - v_srate / v_pack) > 0.02 OR (v_gst IS NOT NULL AND (v_gst < 0 OR v_gst > 100)) THEN
      RAISE EXCEPTION 'Row % (%): check batch, expiry, pack, qty (more than 0), Srate, Prate, Urate (= Srate ÷ Pack) and GST', COALESCE(x->>'row', v_n::text), v_name;
    END IF;
  END LOOP;

  -- 1) removed rows
  FOR x IN SELECT value FROM jsonb_array_elements(v_remove) LOOP
    IF EXISTS (SELECT 1 FROM public.opening_stock_items WHERE id = (x #>> '{}')::uuid AND session_id = v_session.id) THEN
      PERFORM public._opening_remove_item((x #>> '{}')::uuid, 'removed');
      v_removed := v_removed + 1;
    END IF;
  END LOOP;

  -- 2) changed and new rows
  v_n := 0;
  FOR x IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
    v_n := v_n + 1;
    v_med := (x->>'medicine_id')::uuid;
    v_pack := (x->>'pack_size')::numeric; v_total := round((x->>'qty')::numeric, 3);
    v_srate := (x->>'srate')::numeric; v_prate := (x->>'prate')::numeric;
    v_urate := COALESCE(NULLIF(x->>'urate', '')::numeric, v_srate / v_pack); v_gst := NULLIF(x->>'tax_rate', '')::numeric;
    v_bn := trim(x->>'batch_no'); v_ex := (x->>'expiry')::date;
    v_dist := COALESCE(NULLIF(x->>'distributor_id', '')::uuid, public._distributor_by_name(v_branch, x->>'distributor_name'));
    SELECT name INTO v_name FROM public.medicines WHERE id = v_med;
    o := NULL;
    SELECT * INTO o FROM public.opening_stock_items WHERE id = NULLIF(x->>'item_id', '')::uuid AND session_id = v_session.id FOR UPDATE;
    IF o.id IS NOT NULL AND o.medicine_id <> v_med THEN
      -- the row now belongs to another medicine: take the old one out (only while untouched) and add a new row
      PERFORM public._opening_remove_item(o.id, 'moved to another medicine');
      v_removed := v_removed + 1;
      o := NULL;
    END IF;
    IF o.id IS NOT NULL THEN
      SELECT * INTO b FROM public.medicine_batches WHERE id = o.batch_id FOR UPDATE;
      IF b.id IS NULL THEN RAISE EXCEPTION 'Row % (%): the stock batch of this row is missing', COALESCE(x->>'row', v_n::text), v_name; END IF;
      IF lower(b.batch_no) <> lower(v_bn) AND EXISTS (SELECT 1 FROM public.medicine_batches WHERE branch_id = v_branch AND medicine_id = v_med
                                                       AND lower(batch_no) = lower(v_bn) AND id <> b.id) THEN
        RAISE EXCEPTION 'Row % (%): batch % already exists — use another batch number', COALESCE(x->>'row', v_n::text), v_name, v_bn;
      END IF;
      v_delta := v_total - o.qty;
      v_used := GREATEST(0, o.qty - b.qty);
      IF b.qty + v_delta < 0 THEN
        RAISE EXCEPTION 'Row % (%, batch %): % unit(s) already sold or used, so the qty cannot be less than %',
          COALESCE(x->>'row', v_n::text), v_name, v_bn, v_used, v_used;
      END IF;
      v_old := jsonb_build_object('item_id', o.id, 'medicine', v_name, 'batch_no', o.batch_no, 'qty', o.qty, 'expiry', o.expiry, 'pack', o.pack_size,
                                  'srate', o.srate, 'prate', o.prate, 'gst', o.tax_rate);
      UPDATE public.medicine_batches SET batch_no = v_bn, expiry = v_ex, quarantined = (v_ex <= v_today) OR (quarantined AND v_ex = expiry),
        qty = qty + v_delta, unit_cost = round(v_prate / v_pack, 4), pack_size = v_pack, pack_qty = round((qty + v_delta) / v_pack, 3),
        mrp = round(v_urate, 2), tax_rate = COALESCE(v_gst, tax_rate), distributor_id = COALESCE(v_dist, distributor_id)
      WHERE id = b.id;
      IF v_delta <> 0 THEN
        INSERT INTO public.stock_movements(branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
        VALUES (v_branch, v_med, b.id, 'adjustment', v_delta, 'opening_stock_batch_edit', o.id, auth.uid(), 'Initial stock edited: ' || left(v_reason, 200));
      END IF;
      UPDATE public.inventory_cost_layers SET unit_cost = round(v_prate / v_pack, 6)
      WHERE batch_id = b.id AND layer_type IN ('opening_stock', 'adjustment') AND purchase_item_id IS NULL;
      UPDATE public.opening_stock_items SET batch_no = v_bn, expiry = v_ex, qty = v_total, unit_cost = round(v_prate / v_pack, 4),
        mrp = round(v_urate, 2), selling_price = round(v_urate, 2), pack_size = v_pack, pack_qty = round(v_total / v_pack, 3),
        srate = v_srate, prate = v_prate, urate = v_urate, tax_rate = v_gst, distributor_id = v_dist,
        serial_no = COALESCE(NULLIF(x->>'serial_no', ''), serial_no)
      WHERE id = o.id;
      UPDATE public.medicines SET mrp = round(v_urate, 2), selling_price = round(v_urate, 2), purchase_price = round(v_prate / v_pack, 4),
        tax_rate = COALESCE(v_gst, tax_rate) WHERE id = v_med;
      v_changed := v_changed + 1;
      v_log := v_log || jsonb_build_array(jsonb_build_object('before', v_old, 'after', jsonb_build_object('batch_no', v_bn, 'qty', v_total, 'expiry', v_ex,
                 'pack', v_pack, 'srate', v_srate, 'prate', v_prate, 'gst', v_gst)));
    ELSE
      IF EXISTS (SELECT 1 FROM public.medicine_batches WHERE branch_id = v_branch AND medicine_id = v_med AND lower(batch_no) = lower(v_bn)
                 AND id IN (SELECT batch_id FROM public.opening_stock_items WHERE session_id = v_session.id AND batch_id IS NOT NULL)) THEN
        RAISE EXCEPTION 'Row % (%): batch % is already in the initial stock — change that row instead of adding it again', COALESCE(x->>'row', v_n::text), v_name, v_bn;
      END IF;
      INSERT INTO public.opening_stock_items(session_id, branch_id, medicine_id, batch_no, expiry, qty, unit_cost, mrp, selling_price,
        serial_no, pack_size, pack_qty, srate, prate, urate, tax_rate, distributor_id)
      VALUES (v_session.id, v_branch, v_med, v_bn, v_ex, v_total, round(v_prate / v_pack, 4), round(v_urate, 2), round(v_urate, 2),
        NULLIF(x->>'serial_no', ''), v_pack, round(v_total / v_pack, 3), v_srate, v_prate, v_urate, v_gst, v_dist)
      RETURNING id INTO v_item;
      PERFORM public._opening_post_item(v_item);
      v_added := v_added + 1;
      v_log := v_log || jsonb_build_array(jsonb_build_object('added', jsonb_build_object('medicine', v_name, 'batch_no', v_bn, 'qty', v_total)));
    END IF;
  END LOOP;

  UPDATE public.opening_stock_sessions SET notes = CASE WHEN p ? 'notes' THEN NULLIF(trim(p->>'notes'), '') ELSE notes END,
    updated_by = auth.uid(), updated_at = now() WHERE id = v_session.id;
  INSERT INTO public.audit_logs(branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data, at)
  VALUES (v_branch, auth.uid(), 'opening_stock_edited', 'opening_stock_session', v_session.id::text, left(v_reason, 500),
          jsonb_build_object('removed', v_remove), jsonb_build_object('changes', v_log, 'added', v_added, 'removed', v_removed, 'changed', v_changed,
                                                                     'source', COALESCE(p->>'source', 'edit')), now());
  RETURN jsonb_build_object('added', v_added, 'removed', v_removed, 'changed', v_changed);
END;
$$;
REVOKE ALL ON FUNCTION public.opening_stock_bulk_update(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.opening_stock_bulk_update(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
