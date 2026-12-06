-- =============================================================================
-- 0047 · Version 91 · Initial stock
--   1. Qty is the TOTAL stock in units. It is no longer multiplied by the pack size.
--      (Purchase bills are unchanged: stock = pack × qty.)
--      Pack is still used for prices: Urate = Srate ÷ Pack, unit cost = Prate ÷ Pack, Net Amount = Prate ÷ Pack × Qty.
--   2. A batch number that already exists for the medicine (e.g. from a purchase) is joined to that batch instead of
--      stopping the submit (same rule as purchases, migration 0045).
--   3. Admin can edit the initial stock after it is submitted: every column of every row, add rows, remove rows.
--      Stock and cost layers are corrected; a quantity cannot go below what is already sold; a row whose stock is used
--      cannot be removed. Reason required, audit log with before / after.
-- Run after 0046. Safe to run more than once.
-- =============================================================================

-- 1 · Save draft: qty = total units
CREATE OR REPLACE FUNCTION public.opening_stock_save_draft(p_items jsonb, p_notes text DEFAULT NULL::text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_branch uuid := public.my_branch_id(); v_session public.opening_stock_sessions%rowtype; x jsonb; v_med uuid;
  v_pack numeric; v_total numeric; v_prate numeric; v_srate numeric; v_urate numeric; v_gst numeric;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF coalesce(public.my_role(),'') NOT IN ('super_admin','admin') THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF NOT coalesce(app.session_ok(),false) THEN RAISE EXCEPTION 'An active work session is required'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Add at least one stock batch'; END IF;
  IF jsonb_array_length(p_items) > 2000 THEN RAISE EXCEPTION 'Maximum 2,000 batch rows per draft'; END IF;
  INSERT INTO public.opening_stock_sessions(branch_id,status,notes,created_by,updated_by)
  VALUES (v_branch,'draft',nullif(trim(p_notes),''),auth.uid(),auth.uid()) ON CONFLICT (branch_id) DO NOTHING;
  SELECT * INTO v_session FROM public.opening_stock_sessions WHERE branch_id = v_branch FOR UPDATE;
  IF v_session.status <> 'draft' THEN RAISE EXCEPTION 'Opening stock has already been submitted — use "Edit initial stock" to change it'; END IF;
  DELETE FROM public.opening_stock_items WHERE session_id = v_session.id;
  FOR x IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_med := (x->>'medicine_id')::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.medicines m WHERE m.id = v_med AND m.branch_id = v_branch AND m.active) THEN
      RAISE EXCEPTION 'Medicine missing, inactive or outside this branch';
    END IF;
    v_pack := coalesce(nullif(x->>'pack_size','')::numeric, 1);
    v_total := coalesce(nullif(x->>'qty','')::numeric, 0);            -- total units (v91)
    v_srate := coalesce(nullif(x->>'srate','')::numeric, nullif(x->>'mrp','')::numeric, 0);
    v_prate := coalesce(nullif(x->>'prate','')::numeric, 0);
    v_urate := coalesce(nullif(x->>'urate','')::numeric, CASE WHEN v_pack > 0 THEN v_srate / v_pack ELSE 0 END);
    v_gst := nullif(x->>'tax_rate','')::numeric;
    IF v_pack <= 0 OR v_total <= 0
      OR coalesce(trim(x->>'batch_no'),'') = '' OR nullif(x->>'expiry','') IS NULL
      OR v_srate < 0 OR v_prate < 0 OR v_urate < 0 OR abs(v_urate - (v_srate / v_pack)) > 0.02
      OR (v_gst IS NOT NULL AND (v_gst < 0 OR v_gst > 100)) THEN
      RAISE EXCEPTION 'Invalid stock row: verify batch, expiry, pack, quantity, rates and GST %%';
    END IF;
    INSERT INTO public.opening_stock_items(session_id,branch_id,medicine_id,batch_no,expiry,qty,unit_cost,mrp,selling_price,
      serial_no,pack_size,pack_qty,srate,prate,urate,tax_rate,distributor_id)
    VALUES (v_session.id,v_branch,v_med,trim(x->>'batch_no'),(x->>'expiry')::date,v_total,round(v_prate/v_pack,4),round(v_urate,2),round(v_urate,2),
      nullif(x->>'serial_no',''),v_pack,round(v_total/v_pack,3),v_srate,v_prate,v_urate,v_gst,
      COALESCE(nullif(x->>'distributor_id','')::uuid, public._distributor_by_name(v_branch, x->>'distributor_name')));
  END LOOP;
  UPDATE public.opening_stock_sessions SET notes = nullif(trim(p_notes),''), updated_by = auth.uid(), updated_at = now() WHERE id = v_session.id;
  RETURN v_session.id;
END;
$function$;

-- Post one opening-stock row into live stock (new batch, or joined to an existing batch of the same number).
CREATE OR REPLACE FUNCTION public._opening_post_item(p_item uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE i public.opening_stock_items; b public.medicine_batches%ROWTYPE; v_batch uuid; v_name text;
BEGIN
  SELECT * INTO i FROM public.opening_stock_items WHERE id = p_item FOR UPDATE;
  SELECT name INTO v_name FROM public.medicines WHERE id = i.medicine_id;
  SELECT * INTO b FROM public.medicine_batches WHERE branch_id = i.branch_id AND medicine_id = i.medicine_id AND lower(batch_no) = lower(i.batch_no) FOR UPDATE;
  IF FOUND THEN
    PERFORM public._purchase_batch_expiry(b.id, i.expiry, 'Initial stock shows another expiry for batch ' || i.batch_no || ' of ' || v_name);
    UPDATE public.medicine_batches SET qty = qty + i.qty, unit_cost = i.unit_cost, mrp = round(i.urate, 2),
      tax_rate = COALESCE(i.tax_rate, tax_rate), pack_size = i.pack_size, distributor_id = COALESCE(i.distributor_id, distributor_id)
    WHERE id = b.id;
    v_batch := b.id;
  ELSE
    INSERT INTO public.medicine_batches(branch_id,medicine_id,batch_no,expiry,qty,quarantined,unit_cost,pack_size,pack_qty,mrp,tax_rate,price_includes_tax,distributor_id)
    VALUES (i.branch_id,i.medicine_id,i.batch_no,i.expiry,i.qty,(i.expiry <= (now() AT TIME ZONE 'Asia/Kolkata')::date),i.unit_cost,i.pack_size,round(i.qty/i.pack_size,3),
            round(i.urate,2),i.tax_rate,true,i.distributor_id)
    RETURNING id INTO v_batch;
  END IF;
  UPDATE public.opening_stock_items SET batch_id = v_batch WHERE id = i.id;
  -- the FIFO trigger creates the opening-stock cost layer at the batch's unit cost
  INSERT INTO public.stock_movements(branch_id,medicine_id,batch_id,movement_type,qty,ref_type,ref_id,created_by,reason)
  VALUES (i.branch_id,i.medicine_id,v_batch,'opening_stock',i.qty,'opening_stock',i.session_id,auth.uid(),
    CASE WHEN i.expiry <= (now() AT TIME ZONE 'Asia/Kolkata')::date THEN 'Takeover opening stock; expired batch quarantined' ELSE 'Pharmacy takeover opening stock' END);
  UPDATE public.medicines SET mrp = round(i.urate,2), selling_price = round(i.urate,2), purchase_price = i.unit_cost,
         tax_rate = CASE WHEN COALESCE(tax_rate, 0) = 0 AND i.tax_rate IS NOT NULL THEN i.tax_rate ELSE tax_rate END
  WHERE id = i.medicine_id;
  RETURN v_batch;
END;
$$;
REVOKE ALL ON FUNCTION public._opening_post_item(uuid) FROM PUBLIC, anon, authenticated;

-- 2 · Submit
CREATE OR REPLACE FUNCTION public.opening_stock_submit()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_branch uuid := public.my_branch_id(); v_session public.opening_stock_sessions%rowtype; i public.opening_stock_items%rowtype;
  v_count integer := 0; v_value numeric := 0;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF coalesce(public.my_role(),'') NOT IN ('super_admin','admin') THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF NOT coalesce(app.session_ok(),false) THEN RAISE EXCEPTION 'An active work session is required'; END IF;
  SELECT * INTO v_session FROM public.opening_stock_sessions WHERE branch_id = v_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No saved opening-stock draft'; END IF;
  IF v_session.status <> 'draft' THEN RAISE EXCEPTION 'Opening stock has already been submitted'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.opening_stock_items WHERE session_id = v_session.id) THEN RAISE EXCEPTION 'Draft is empty'; END IF;
  FOR i IN SELECT * FROM public.opening_stock_items WHERE session_id = v_session.id AND branch_id = v_branch ORDER BY id LOOP
    PERFORM public._opening_post_item(i.id);
    v_count := v_count + 1; v_value := v_value + (i.qty * i.unit_cost);
  END LOOP;
  UPDATE public.opening_stock_sessions SET status = 'submitted', submitted_by = auth.uid(), submitted_at = now(), updated_at = now(), updated_by = auth.uid()
  WHERE id = v_session.id;
  INSERT INTO public.audit_logs(branch_id,user_id,action,entity_type,entity_id,reason,before_data,after_data,at)
  VALUES (v_branch,auth.uid(),'opening_stock_submitted','opening_stock_session',v_session.id::text,'Initial takeover stock posted',
    jsonb_build_object('status','draft'),jsonb_build_object('status','submitted','batch_count',v_count,'stock_value',round(v_value,2)),now());
  RETURN v_session.id;
END;
$function$;

-- A batch is "used" when anything other than the initial stock (and its corrections) has touched it.
CREATE OR REPLACE FUNCTION public._opening_batch_used(p_batch uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.sales_items WHERE batch_id = p_batch)
      OR EXISTS (SELECT 1 FROM public.purchase_items WHERE batch_id = p_batch)
      OR EXISTS (SELECT 1 FROM public.purchase_return_items WHERE batch_id = p_batch)
      OR EXISTS (SELECT 1 FROM public.sales_return_items WHERE batch_id = p_batch)
      OR (SELECT count(*) FROM public.opening_stock_items WHERE batch_id = p_batch) > 1
      OR EXISTS (SELECT 1 FROM public.stock_movements WHERE batch_id = p_batch
                   AND movement_type <> 'opening_stock' AND COALESCE(ref_type, '') <> 'opening_stock_batch_edit')
$$;
REVOKE ALL ON FUNCTION public._opening_batch_used(uuid) FROM PUBLIC, anon, authenticated;

-- 3 · Edit after submit
-- p: { reason, notes, rows:[{item_id?, medicine_id, batch_no, expiry, pack_size, qty (total units), srate, prate, urate,
--                            tax_rate, serial_no, distributor_id?, distributor_name?}] }
CREATE OR REPLACE FUNCTION public.opening_stock_edit(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._edit_admin();
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_session public.opening_stock_sessions%ROWTYPE;
  v_reason text := NULLIF(trim(COALESCE(p->>'reason', '')), '');
  v_rows jsonb := p->'rows';
  o record; x jsonb; b public.medicine_batches%ROWTYPE; v_name text;
  v_med uuid; v_pack numeric; v_total numeric; v_srate numeric; v_prate numeric; v_urate numeric; v_gst numeric; v_bn text; v_ex date; v_dist uuid;
  v_delta numeric; v_item uuid; v_before jsonb; v_after jsonb; v_added int := 0; v_removed int := 0; v_changed int := 0;
BEGIN
  IF v_reason IS NULL THEN RAISE EXCEPTION 'Write the reason for editing the initial stock'; END IF;
  SELECT * INTO v_session FROM public.opening_stock_sessions WHERE branch_id = v_branch FOR UPDATE;
  IF NOT FOUND OR v_session.status <> 'submitted' THEN RAISE EXCEPTION 'Initial stock is not submitted yet — change the draft instead'; END IF;
  IF jsonb_typeof(v_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(v_rows) = 0 THEN RAISE EXCEPTION 'Keep at least one stock row'; END IF;
  IF jsonb_array_length(v_rows) > 2000 THEN RAISE EXCEPTION 'Maximum 2,000 rows'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('medicine_id', medicine_id, 'batch_no', batch_no, 'expiry', expiry, 'qty', qty, 'pack_size', pack_size,
    'srate', srate, 'prate', prate, 'urate', urate, 'tax_rate', tax_rate, 'distributor_id', distributor_id) ORDER BY serial_no, batch_no), '[]'::jsonb)
  INTO v_before FROM public.opening_stock_items WHERE session_id = v_session.id;

  -- validate every row first
  FOR x IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
    v_pack := COALESCE(NULLIF(x->>'pack_size', '')::numeric, 0);
    v_total := COALESCE(NULLIF(x->>'qty', '')::numeric, 0);
    v_srate := COALESCE(NULLIF(x->>'srate', '')::numeric, -1);
    v_prate := COALESCE(NULLIF(x->>'prate', '')::numeric, -1);
    v_urate := COALESCE(NULLIF(x->>'urate', '')::numeric, CASE WHEN v_pack > 0 THEN v_srate / v_pack END);
    v_gst := NULLIF(x->>'tax_rate', '')::numeric;
    IF NOT EXISTS (SELECT 1 FROM public.medicines WHERE id = NULLIF(x->>'medicine_id', '')::uuid AND branch_id = v_branch) THEN
      RAISE EXCEPTION 'Medicine missing or outside this branch';
    END IF;
    IF v_pack <= 0 OR v_total <= 0 OR trim(COALESCE(x->>'batch_no', '')) = '' OR NULLIF(x->>'expiry', '') IS NULL
       OR v_srate < 0 OR v_prate < 0 OR v_urate < 0 OR abs(v_urate - v_srate / v_pack) > 0.02 OR (v_gst IS NOT NULL AND (v_gst < 0 OR v_gst > 100)) THEN
      RAISE EXCEPTION 'Invalid stock row (%): check batch, expiry, pack, qty, rates and GST', COALESCE((SELECT name FROM public.medicines WHERE id = (x->>'medicine_id')::uuid), '?');
    END IF;
  END LOOP;

  -- 1) rows removed, or whose medicine changed: take them out (only while the stock is untouched)
  FOR o IN SELECT i.* FROM public.opening_stock_items i WHERE i.session_id = v_session.id LOOP
    SELECT e INTO x FROM jsonb_array_elements(v_rows) e WHERE e->>'item_id' = o.id::text LIMIT 1;
    CONTINUE WHEN x IS NOT NULL AND (x->>'medicine_id')::uuid = o.medicine_id;
    SELECT name INTO v_name FROM public.medicines WHERE id = o.medicine_id;
    IF o.batch_id IS NOT NULL THEN
      SELECT * INTO b FROM public.medicine_batches WHERE id = o.batch_id FOR UPDATE;
      IF public._opening_batch_used(b.id) OR EXISTS (SELECT 1 FROM public.inventory_cost_layers l WHERE l.batch_id = b.id
           AND (l.layer_type NOT IN ('opening_stock', 'adjustment') OR l.remaining_qty <> l.received_qty)) THEN
        RAISE EXCEPTION '% (batch %): this stock is already sold or used, so the row cannot be % — you can still change its qty (not below what is used), rates, expiry and batch no.',
          v_name, b.batch_no, CASE WHEN x IS NULL THEN 'removed' ELSE 'moved to another medicine' END;
      END IF;
      BEGIN
        DELETE FROM public.inventory_adjustment_allocations WHERE cost_layer_id IN (SELECT id FROM public.inventory_cost_layers WHERE batch_id = b.id);
        DELETE FROM public.inventory_cost_layers WHERE batch_id = b.id;
        DELETE FROM public.stock_movements WHERE batch_id = b.id;
        UPDATE public.opening_stock_items SET batch_id = NULL WHERE id = o.id;
        DELETE FROM public.medicine_batches WHERE id = b.id;
      EXCEPTION WHEN foreign_key_violation THEN
        RAISE EXCEPTION '% (batch %) is held in a bill or another record, so the row cannot be removed now', v_name, b.batch_no;
      END;
    END IF;
    DELETE FROM public.opening_stock_items WHERE id = o.id;
    v_removed := v_removed + 1;
  END LOOP;

  -- 2) changed rows in place, and new rows
  FOR x IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
    v_med := (x->>'medicine_id')::uuid;
    v_pack := (x->>'pack_size')::numeric; v_total := round((x->>'qty')::numeric, 3);
    v_srate := (x->>'srate')::numeric; v_prate := (x->>'prate')::numeric;
    v_urate := COALESCE(NULLIF(x->>'urate', '')::numeric, v_srate / v_pack); v_gst := NULLIF(x->>'tax_rate', '')::numeric;
    v_bn := trim(x->>'batch_no'); v_ex := (x->>'expiry')::date;
    v_dist := COALESCE(NULLIF(x->>'distributor_id', '')::uuid, public._distributor_by_name(v_branch, x->>'distributor_name'));
    SELECT name INTO v_name FROM public.medicines WHERE id = v_med;
    SELECT * INTO o FROM public.opening_stock_items WHERE id = NULLIF(x->>'item_id', '')::uuid AND session_id = v_session.id FOR UPDATE;
    IF FOUND THEN
      SELECT * INTO b FROM public.medicine_batches WHERE id = o.batch_id FOR UPDATE;
      IF b.batch_no <> v_bn THEN
        IF EXISTS (SELECT 1 FROM public.medicine_batches WHERE branch_id = v_branch AND medicine_id = v_med AND lower(batch_no) = lower(v_bn) AND id <> b.id) THEN
          RAISE EXCEPTION 'Batch % of % already exists — use another batch number', v_bn, v_name;
        END IF;
      END IF;
      v_delta := v_total - o.qty;
      IF b.qty + v_delta < 0 THEN
        RAISE EXCEPTION '% (batch %): % unit(s) already sold or used, so the initial qty cannot be less than %', v_name, v_bn, o.qty - b.qty, o.qty - b.qty;
      END IF;
      UPDATE public.medicine_batches SET batch_no = v_bn, expiry = v_ex, quarantined = (v_ex <= v_today) OR (quarantined AND v_ex = expiry),
        qty = qty + v_delta, unit_cost = round(v_prate / v_pack, 4), pack_size = v_pack, pack_qty = round((qty + v_delta) / v_pack, 3),
        mrp = round(v_urate, 2), tax_rate = COALESCE(v_gst, tax_rate), distributor_id = COALESCE(v_dist, distributor_id)
      WHERE id = b.id;
      IF v_delta <> 0 THEN
        -- the FIFO trigger adds a cost layer for more stock, or consumes the oldest layers for less
        INSERT INTO public.stock_movements(branch_id,medicine_id,batch_id,movement_type,qty,ref_type,ref_id,created_by,reason)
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
      IF v_delta <> 0 OR b.batch_no <> v_bn OR b.expiry <> v_ex OR o.prate <> v_prate OR o.srate <> v_srate OR o.pack_size <> v_pack
         OR o.tax_rate IS DISTINCT FROM v_gst THEN v_changed := v_changed + 1; END IF;
    ELSE
      INSERT INTO public.opening_stock_items(session_id,branch_id,medicine_id,batch_no,expiry,qty,unit_cost,mrp,selling_price,
        serial_no,pack_size,pack_qty,srate,prate,urate,tax_rate,distributor_id)
      VALUES (v_session.id, v_branch, v_med, v_bn, v_ex, v_total, round(v_prate / v_pack, 4), round(v_urate, 2), round(v_urate, 2),
        NULLIF(x->>'serial_no', ''), v_pack, round(v_total / v_pack, 3), v_srate, v_prate, v_urate, v_gst, v_dist)
      RETURNING id INTO v_item;
      PERFORM public._opening_post_item(v_item);
      v_added := v_added + 1;
    END IF;
  END LOOP;

  UPDATE public.opening_stock_sessions SET notes = CASE WHEN p ? 'notes' THEN NULLIF(trim(p->>'notes'), '') ELSE notes END,
    updated_by = auth.uid(), updated_at = now() WHERE id = v_session.id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('medicine_id', medicine_id, 'batch_no', batch_no, 'expiry', expiry, 'qty', qty, 'pack_size', pack_size,
    'srate', srate, 'prate', prate, 'urate', urate, 'tax_rate', tax_rate, 'distributor_id', distributor_id) ORDER BY serial_no, batch_no), '[]'::jsonb)
  INTO v_after FROM public.opening_stock_items WHERE session_id = v_session.id;
  INSERT INTO public.audit_logs(branch_id,user_id,action,entity_type,entity_id,reason,before_data,after_data,at)
  VALUES (v_branch, auth.uid(), 'opening_stock_edited', 'opening_stock_session', v_session.id::text, left(v_reason, 500),
          jsonb_build_object('rows', v_before), jsonb_build_object('rows', v_after, 'added', v_added, 'removed', v_removed, 'changed', v_changed), now());
  RETURN jsonb_build_object('added', v_added, 'removed', v_removed, 'changed', v_changed);
END;
$$;
REVOKE ALL ON FUNCTION public.opening_stock_edit(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.opening_stock_edit(jsonb) TO authenticated;

-- Check: should say true
SELECT 'initial stock: qty = total units, editable after submit' AS check_name,
  (EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'opening_stock_edit')
   AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'opening_stock_save_draft' AND prosrc LIKE '%v_pack * v_pack_qty%'))::text AS result;
