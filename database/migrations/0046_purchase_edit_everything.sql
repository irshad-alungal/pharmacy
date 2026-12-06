-- =============================================================================
-- 0046 · Version 90 · Admin can change EVERY detail of a posted purchase bill
--
--   New compared with 0043:
--     * Header: supplier order ref., order date, payment terms and "net amount on bill" (printed total) too.
--     * Distributor can change even when payments exist (the payments move to the new distributor);
--       only debit / credit notes against the bill still block it.
--     * A line's medicine, pack size or batch number can change. When the change needs the stock to move
--       (another medicine, another pack, a batch number shared with other bills or already used), the old line
--       is taken out and the new one is put in — allowed while that stock is not sold yet.
--     * Expiry can always change. For a batch shared with other bills the 0045 rule applies
--       (same month → nothing changes; other month → the batch takes the bill's expiry, audited).
--     * Payments for the bill can be edited, removed or added (Cash / UPI, reference). A changed or removed
--       payment is reversed (never deleted) and a new one is recorded, so the ledger keeps the full history.
--   Admin only, reason required, same purchase number, audit log with before / after.
-- Run after 0045. Safe to run more than once.
-- =============================================================================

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
        'used', EXISTS (SELECT 1 FROM public.inventory_cost_layers l WHERE l.purchase_item_id = pi.id AND (l.remaining_qty <> l.received_qty OR public._edit_layer_used(l.id))),
        'batch_shared', EXISTS (SELECT 1 FROM public.purchase_items x WHERE x.batch_id = pi.batch_id AND x.id <> pi.id)
                        OR EXISTS (SELECT 1 FROM public.opening_stock_items os WHERE os.batch_id = pi.batch_id)) ORDER BY m.name, pi.id)
      FROM public.purchase_items pi JOIN public.medicines m ON m.id = pi.medicine_id JOIN public.medicine_batches b ON b.id = pi.batch_id
      WHERE pi.invoice_id = inv.id), '[]'::jsonb),
    'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', id, 'payment_no', payment_no, 'amount', amount, 'method', method,
        'reference', reference, 'created_at', created_at) ORDER BY created_at)
      FROM public.supplier_payments WHERE purchase_invoice_id = inv.id AND status = 'posted'), '[]'::jsonb),
    'paid', v_paid, 'notes_total', v_notes,
    'can_change_distributor', v_notes = 0,
    'blocked', CASE WHEN inv.status <> 'confirmed' THEN 'This purchase bill is ' || inv.status || ' and cannot be edited.'
                    WHEN v_ret IS NOT NULL THEN 'This bill has a purchase return (' || v_ret || '). Edit or delete the return first, then edit the bill.' END);
END;
$$;

-- Take one purchase line out completely (only while none of its stock is sold or used).
CREATE OR REPLACE FUNCTION public._purchase_line_out(p_item uuid, p_why text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE o public.purchase_items; inv public.purchase_invoices; b public.medicine_batches%ROWTYPE; l record; v_base numeric; v_name text;
BEGIN
  SELECT * INTO o FROM public.purchase_items WHERE id = p_item FOR UPDATE;
  SELECT * INTO inv FROM public.purchase_invoices WHERE id = o.invoice_id;
  SELECT name INTO v_name FROM public.medicines WHERE id = o.medicine_id;
  SELECT * INTO b FROM public.medicine_batches WHERE id = o.batch_id FOR UPDATE;
  FOR l IN SELECT * FROM public.inventory_cost_layers WHERE purchase_item_id = o.id FOR UPDATE LOOP
    IF l.remaining_qty <> l.received_qty OR public._edit_layer_used(l.id) THEN
      RAISE EXCEPTION '% (batch %): % unit(s) from this line are already sold, so its %. You can still change the quantity (not below what is sold), rate, GST, MRP and expiry',
        v_name, b.batch_no, l.received_qty - l.remaining_qty, p_why;
    END IF;
  END LOOP;
  v_base := o.base_qty + COALESCE(o.free_base_qty, 0);
  IF b.qty < v_base THEN RAISE EXCEPTION '% (batch %): only % in stock, cannot take out %', v_name, b.batch_no, b.qty, v_base; END IF;
  DELETE FROM public.inventory_cost_layers WHERE purchase_item_id = o.id;
  UPDATE public.medicine_batches SET qty = qty - v_base WHERE id = b.id;
  INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
  VALUES (o.branch_id, o.medicine_id, o.batch_id, 'purchase_in', -v_base, 'purchase_invoice', inv.id, auth.uid(), 'Purchase bill edited — line taken out');
  IF inv.purchase_order_id IS NOT NULL THEN
    UPDATE public.purchase_order_items SET received_qty = greatest(received_qty - o.qty, 0) WHERE order_id = inv.purchase_order_id AND medicine_id = o.medicine_id;
  END IF;
  DELETE FROM public.purchase_items WHERE id = o.id;
END;
$$;
REVOKE ALL ON FUNCTION public._purchase_line_out(uuid, text) FROM PUBLIC, anon, authenticated;

-- Same batch number with another expiry (rule of 0045): different month → batch takes the bill's expiry (audited).
CREATE OR REPLACE FUNCTION public._purchase_batch_expiry(p_batch uuid, p_expiry date, p_why text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE b public.medicine_batches%ROWTYPE;
BEGIN
  SELECT * INTO b FROM public.medicine_batches WHERE id = p_batch FOR UPDATE;
  IF b.expiry = p_expiry OR date_trunc('month', b.expiry) = date_trunc('month', p_expiry) THEN RETURN; END IF;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data)
  VALUES (b.branch_id, auth.uid(), 'batch_expiry_changed', 'medicine_batch', b.id::text, left(p_why, 500),
          jsonb_build_object('expiry', b.expiry), jsonb_build_object('expiry', p_expiry));
  UPDATE public.medicine_batches SET expiry = p_expiry WHERE id = b.id;
END;
$$;
REVOKE ALL ON FUNCTION public._purchase_batch_expiry(uuid, date, text) FROM PUBLIC, anon, authenticated;

-- p: { distributor_id, invoice_no, invoice_date, due_date, order_no, order_date, payment_terms, printed_total, notes,
--      discount, freight, round_off, reason,
--      items:[{purchase_item_id?, medicine_id, batch_no, expiry, pack, qty, free_qty, price, tax_rate, discount, mrp, hsn}],
--      payments?:[{id?, amount, method: cash|upi, reference}] }   (payments omitted = payments not touched)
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
  v_dist uuid := NULLIF(p->>'distributor_id', '')::uuid;
  v_no text := trim(COALESCE(p->>'invoice_no', ''));
  v_date date := NULLIF(p->>'invoice_date', '')::date;
  v_disc numeric := round(COALESCE(NULLIF(p->>'discount', '')::numeric, 0), 2);
  v_freight numeric := round(COALESCE(NULLIF(p->>'freight', '')::numeric, 0), 2);
  v_round numeric := round(COALESCE(NULLIF(p->>'round_off', '')::numeric, 0), 2);
  v_terms text;
  v_before jsonb; v_after jsonb;
  o record; it jsonb; l record; sp record; pm jsonb;
  m public.medicines%ROWTYPE; b public.medicine_batches%ROWTYPE;
  q numeric; fq numeric; pk numeric; pr numeric; tr numeric; ld numeric; net numeric; v_mrp numeric; bn text; ex date;
  v_dp numeric; v_df numeric; v_bid uuid; v_pid uuid; v_struct text;
  sub numeric; tx numeric; tot numeric; v_paid numeric; v_notes numeric := 0; v_j uuid; v_amount numeric;
  v_seen uuid[] := '{}'; v_moved uuid[] := '{}'; v_keep_pay uuid[] := '{}';
BEGIN
  IF v_reason IS NULL THEN RAISE EXCEPTION 'Write the reason for editing this purchase bill'; END IF;
  SELECT * INTO inv FROM public.purchase_invoices WHERE id = p_invoice AND branch_id = v_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase bill not found'; END IF;
  IF inv.status <> 'confirmed' THEN RAISE EXCEPTION 'This purchase bill is % and cannot be edited', inv.status; END IF;
  IF EXISTS (SELECT 1 FROM public.purchase_returns WHERE purchase_invoice_id = inv.id) THEN
    RAISE EXCEPTION 'This bill has a purchase return. Edit or delete the return first, then edit the bill';
  END IF;
  v_dist := COALESCE(v_dist, inv.distributor_id);
  v_terms := COALESCE(NULLIF(p->>'payment_terms', ''), inv.payment_terms);
  IF v_terms IS NOT NULL AND v_terms NOT IN ('credit', 'cash', 'other') THEN RAISE EXCEPTION 'Payment terms must be Credit, Cash or Other'; END IF;
  IF v_no = '' THEN RAISE EXCEPTION 'Supplier invoice number required'; END IF;
  v_date := COALESCE(v_date, inv.invoice_date);
  IF v_date > v_today THEN RAISE EXCEPTION 'Invoice date cannot be in the future'; END IF;
  IF NULLIF(p->>'due_date', '') IS NOT NULL AND (p->>'due_date')::date < v_date THEN RAISE EXCEPTION 'Due date cannot be before the invoice date'; END IF;
  IF NULLIF(p->>'order_date', '') IS NOT NULL AND (p->>'order_date')::date > v_date THEN RAISE EXCEPTION 'Order date cannot be after the invoice date'; END IF;
  IF v_disc < 0 OR v_freight < 0 THEN RAISE EXCEPTION 'Discount and freight cannot be negative'; END IF;
  IF abs(v_round) > 100 THEN RAISE EXCEPTION 'Round off must be within ±100'; END IF;
  IF NULLIF(p->>'printed_total', '') IS NOT NULL AND (p->>'printed_total')::numeric < 0 THEN RAISE EXCEPTION 'Net amount on bill cannot be negative'; END IF;
  IF jsonb_typeof(v_items) IS DISTINCT FROM 'array' OR jsonb_array_length(v_items) = 0 THEN RAISE EXCEPTION 'A purchase bill needs at least one line'; END IF;
  IF jsonb_array_length(v_items) > 500 THEN RAISE EXCEPTION 'Too many purchase lines'; END IF;
  IF to_regclass('public.dc_notes') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(sum(CASE WHEN note_type = 'dn_from_distributor' THEN -amount ELSE amount END), 0) FROM public.dc_notes WHERE purchase_invoice_id = $1 AND status = 'posted'$q$ INTO v_notes USING inv.id;
  END IF;
  IF v_dist <> inv.distributor_id THEN
    IF v_notes <> 0 THEN RAISE EXCEPTION 'Debit / credit notes are made against this bill, so the distributor cannot be changed'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.distributors WHERE id = v_dist AND branch_id = v_branch AND active) THEN RAISE EXCEPTION 'Distributor missing or inactive'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.purchase_invoices WHERE branch_id = v_branch AND distributor_id = v_dist AND id <> inv.id
             AND lower(trim(supplier_invoice_no)) = lower(v_no)) THEN
    RAISE EXCEPTION 'Supplier invoice % from this distributor is already posted', v_no;
  END IF;

  SELECT to_jsonb(inv) || jsonb_build_object(
     'items', (SELECT jsonb_agg(jsonb_build_object('medicine_id', medicine_id, 'batch_id', batch_id, 'qty', qty, 'free_qty', free_qty, 'pack', unit_factor,
       'price', unit_price, 'tax_rate', tax_rate, 'discount', line_discount, 'line_net', line_net, 'mrp', mrp)) FROM public.purchase_items WHERE invoice_id = inv.id),
     'payments', (SELECT jsonb_agg(jsonb_build_object('payment_no', payment_no, 'amount', amount, 'method', method, 'reference', reference)) FROM public.supplier_payments WHERE purchase_invoice_id = inv.id AND status = 'posted'))
  INTO v_before;

  -- 1) take out lines that are removed, or whose medicine / pack / batch change needs the stock to move
  FOR o IN SELECT pi.*, b0.batch_no AS cur_batch FROM public.purchase_items pi JOIN public.medicine_batches b0 ON b0.id = pi.batch_id WHERE pi.invoice_id = inv.id LOOP
    SELECT e INTO it FROM jsonb_array_elements(v_items) e WHERE e->>'purchase_item_id' = o.id::text LIMIT 1;
    v_struct := NULL;
    IF it IS NULL THEN v_struct := 'line cannot be removed';
    ELSIF NULLIF(it->>'medicine_id', '')::uuid IS DISTINCT FROM o.medicine_id THEN v_struct := 'medicine cannot be changed';
    ELSIF COALESCE(NULLIF(it->>'pack', '')::numeric, 1) <> o.unit_factor THEN v_struct := 'pack size cannot be changed';
    ELSIF trim(COALESCE(it->>'batch_no', '')) <> o.cur_batch AND (
            EXISTS (SELECT 1 FROM public.purchase_items x WHERE x.batch_id = o.batch_id AND x.id <> o.id)
         OR EXISTS (SELECT 1 FROM public.opening_stock_items os WHERE os.batch_id = o.batch_id)
         OR EXISTS (SELECT 1 FROM public.medicine_batches x WHERE x.branch_id = v_branch AND x.medicine_id = o.medicine_id
                      AND x.batch_no = trim(it->>'batch_no') AND x.id <> o.batch_id)) THEN
      v_struct := 'batch number cannot be changed (the stock would have to move to another batch)';
    END IF;
    IF v_struct IS NOT NULL THEN
      PERFORM public._purchase_line_out(o.id, v_struct);
      IF it IS NOT NULL THEN v_moved := v_moved || o.id; END IF;
    END IF;
  END LOOP;

  -- 2) changed lines in place, and new lines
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

    SELECT * INTO o FROM public.purchase_items WHERE id = NULLIF(it->>'purchase_item_id', '')::uuid AND invoice_id = inv.id FOR UPDATE;
    IF FOUND THEN
      IF o.id = ANY (v_seen) THEN RAISE EXCEPTION 'The same line is sent twice'; END IF;
      v_seen := v_seen || o.id;
      SELECT * INTO b FROM public.medicine_batches WHERE id = o.batch_id FOR UPDATE;
      -- batch number correction (only reached when the batch belongs to this line alone and the new number is free)
      IF b.batch_no <> bn THEN UPDATE public.medicine_batches SET batch_no = bn WHERE id = b.id; END IF;
      -- expiry
      IF b.expiry <> ex THEN
        IF EXISTS (SELECT 1 FROM public.purchase_items x WHERE x.batch_id = b.id AND x.id <> o.id)
           OR EXISTS (SELECT 1 FROM public.opening_stock_items os WHERE os.batch_id = b.id) THEN
          PERFORM public._purchase_batch_expiry(b.id, ex, 'Purchase bill ' || v_no || ' edited: ' || v_reason);
        ELSE
          UPDATE public.medicine_batches SET expiry = ex WHERE id = b.id;
        END IF;
      END IF;
      v_dp := (q - o.qty) * pk;
      v_df := (fq - COALESCE(o.free_qty, 0)) * pk;
      SELECT * INTO l FROM public.inventory_cost_layers WHERE purchase_item_id = o.id AND layer_type = 'paid' FOR UPDATE;
      IF FOUND THEN
        IF l.remaining_qty + v_dp < 0 THEN
          RAISE EXCEPTION '% (batch %): % already sold, so the quantity cannot be less than % packs', m.name, bn, l.received_qty - l.remaining_qty, ceil((l.received_qty - l.remaining_qty) / pk);
        END IF;
        UPDATE public.inventory_cost_layers SET received_qty = q * pk, remaining_qty = remaining_qty + v_dp, unit_cost = round(net / (q * pk), 6) WHERE id = l.id;
      END IF;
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
      SELECT qty INTO v_amount FROM public.medicine_batches WHERE id = b.id;
      IF v_amount + v_dp + v_df < 0 THEN RAISE EXCEPTION '% (batch %): not enough stock left to lower the quantity', m.name, bn; END IF;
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
        free_qty = CASE WHEN fq > 0 THEN fq END, free_base_qty = CASE WHEN fq > 0 THEN fq * pk END, mrp = v_mrp, hsn = NULLIF(trim(COALESCE(it->>'hsn', '')), '')
      WHERE id = o.id;
      UPDATE public.medicines SET purchase_price = round(pr / pk, 2) WHERE id = m.id;
    ELSE
      -- new line, or a line taken out above because its medicine / pack / batch changed
      SELECT * INTO b FROM public.medicine_batches WHERE branch_id = v_branch AND medicine_id = m.id AND batch_no = bn FOR UPDATE;
      IF FOUND THEN
        PERFORM public._purchase_batch_expiry(b.id, ex, 'Purchase bill ' || v_no || ' shows another expiry for batch ' || bn || ' of ' || m.name);
        UPDATE public.medicine_batches SET qty = qty + (q + fq) * pk, mrp = COALESCE(round(v_mrp / pk, 2), mrp), tax_rate = tr,
          unit_cost = round(net / (q * pk), 4), pack_size = pk WHERE id = b.id;
        v_bid := b.id;
      ELSE
        IF ex <= v_today THEN RAISE EXCEPTION 'Batch % of % is expired', bn, m.name; END IF;
        INSERT INTO public.medicine_batches (branch_id, medicine_id, batch_no, expiry, qty, quarantined, unit_cost, mrp, tax_rate, pack_size, pack_qty)
        VALUES (v_branch, m.id, bn, ex, (q + fq) * pk, false, round(net / (q * pk), 4), round(v_mrp / pk, 2), tr, pk, q + fq)
        RETURNING id INTO v_bid;
      END IF;
      INSERT INTO public.purchase_items (branch_id, invoice_id, medicine_id, batch_id, qty, unit_id, unit_factor, base_qty,
        unit_price, tax_rate, line_discount, line_net, free_qty, free_base_qty, mrp, hsn)
      VALUES (v_branch, inv.id, m.id, v_bid, q, NULL, pk, q * pk, pr, tr, ld, net,
        CASE WHEN fq > 0 THEN fq END, CASE WHEN fq > 0 THEN fq * pk END, v_mrp, NULLIF(trim(COALESCE(it->>'hsn', '')), ''))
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
  IF tot < v_notes THEN RAISE EXCEPTION 'Notes of ₹% are made against this bill — the new total (₹%) cannot be less', v_notes, tot; END IF;

  UPDATE public.purchase_invoices SET distributor_id = v_dist, supplier_invoice_no = v_no, invoice_date = v_date,
    due_date = CASE WHEN p ? 'due_date' THEN NULLIF(p->>'due_date', '')::date ELSE due_date END,
    order_no = CASE WHEN p ? 'order_no' THEN NULLIF(left(trim(p->>'order_no'), 60), '') ELSE order_no END,
    order_date = CASE WHEN p ? 'order_date' THEN NULLIF(p->>'order_date', '')::date ELSE order_date END,
    payment_terms = v_terms,
    printed_total = CASE WHEN p ? 'printed_total' THEN NULLIF(p->>'printed_total', '')::numeric ELSE printed_total END,
    notes = CASE WHEN p ? 'notes' THEN NULLIF(trim(p->>'notes'), '') ELSE notes END,
    discount = v_disc, freight = v_freight, round_off = v_round, subtotal = sub, tax = tx, total = tot,
    edited_at = now(), edited_by = auth.uid(), edit_count = edit_count + 1
  WHERE id = inv.id;

  -- payments: reverse removed / changed ones (or all, when the distributor changed), record new ones
  IF jsonb_typeof(p->'payments') = 'array' OR v_dist <> inv.distributor_id THEN
    FOR sp IN SELECT * FROM public.supplier_payments WHERE purchase_invoice_id = inv.id AND status = 'posted' ORDER BY created_at LOOP
      SELECT e INTO pm FROM jsonb_array_elements(COALESCE(p->'payments', '[]'::jsonb)) e WHERE e->>'id' = sp.id::text LIMIT 1;
      IF jsonb_typeof(p->'payments') IS DISTINCT FROM 'array' THEN
        pm := jsonb_build_object('amount', sp.amount, 'method', sp.method, 'reference', sp.reference);  -- distributor change: move the payment
      ELSIF pm IS NOT NULL AND v_dist = inv.distributor_id AND round((pm->>'amount')::numeric, 2) = sp.amount
            AND pm->>'method' = sp.method AND COALESCE(NULLIF(trim(pm->>'reference'), ''), '') = COALESCE(sp.reference, '') THEN
        v_keep_pay := v_keep_pay || sp.id;
        CONTINUE;
      END IF;
      PERFORM public.reverse_supplier_payment(sp.id, 'Purchase bill ' || v_no || ' edited: ' || v_reason);
      IF pm IS NOT NULL AND jsonb_typeof(p->'payments') IS DISTINCT FROM 'array' THEN
        PERFORM public.record_supplier_payment(v_dist, sp.amount, sp.method, sp.reference, 'Purchase ' || v_no || ' (moved to new distributor)', inv.id);
      END IF;
    END LOOP;
    IF jsonb_typeof(p->'payments') = 'array' THEN
      FOR pm IN SELECT value FROM jsonb_array_elements(p->'payments') LOOP
        CONTINUE WHEN NULLIF(pm->>'id', '') IS NOT NULL AND (pm->>'id')::uuid = ANY (v_keep_pay);
        v_amount := round(COALESCE(NULLIF(pm->>'amount', '')::numeric, 0), 2);
        CONTINUE WHEN v_amount = 0;
        IF v_amount < 0 OR COALESCE(pm->>'method', '') NOT IN ('cash', 'upi') THEN RAISE EXCEPTION 'Each payment needs a positive amount and Cash or UPI'; END IF;
        PERFORM public.record_supplier_payment(v_dist, v_amount, pm->>'method', NULLIF(trim(COALESCE(pm->>'reference', '')), ''), 'Purchase ' || v_no, inv.id);
      END LOOP;
    END IF;
  END IF;
  SELECT COALESCE(sum(amount), 0) INTO v_paid FROM public.supplier_payments WHERE purchase_invoice_id = inv.id AND status = 'posted';
  IF v_paid > tot + 0.005 THEN RAISE EXCEPTION 'Payments for this bill (₹%) are more than the new total (₹%)', v_paid, tot; END IF;

  v_j := public._edit_ledger_settle(v_branch, ARRAY['purchase_invoice', 'purchase_invoice_edit'], inv.id, 'purchase_invoice_edit',
    'Purchase ' || v_no || ' edited',
    CASE WHEN tot > 0 THEN jsonb_build_array(jsonb_build_object('account', 'purchases', 'net', tot),
      jsonb_build_object('account', 'payables', 'party_type', 'distributor', 'party_id', v_dist, 'net', -tot)) ELSE '[]'::jsonb END);

  SELECT to_jsonb(x) || jsonb_build_object(
     'items', (SELECT jsonb_agg(jsonb_build_object('medicine_id', medicine_id, 'batch_id', batch_id, 'qty', qty, 'free_qty', free_qty, 'pack', unit_factor,
       'price', unit_price, 'tax_rate', tax_rate, 'discount', line_discount, 'line_net', line_net, 'mrp', mrp)) FROM public.purchase_items WHERE invoice_id = inv.id),
     'payments', (SELECT jsonb_agg(jsonb_build_object('payment_no', payment_no, 'amount', amount, 'method', method, 'reference', reference)) FROM public.supplier_payments WHERE purchase_invoice_id = inv.id AND status = 'posted'))
  INTO v_after FROM public.purchase_invoices x WHERE x.id = inv.id;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data, at)
  VALUES (v_branch, auth.uid(), 'purchase_edited', 'purchase_invoice', inv.id::text, left(v_reason, 500), v_before, v_after, now());
  RETURN jsonb_build_object('id', inv.id, 'invoice_no', v_no, 'total', tot, 'old_total', inv.total, 'paid', v_paid, 'journal_id', v_j,
    'distributor_id', v_dist, 'invoice_date', v_date);
END;
$$;

REVOKE ALL ON FUNCTION public.purchase_edit_load(uuid), public.purchase_edit(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_edit_load(uuid), public.purchase_edit(uuid, jsonb) TO authenticated;

-- Check: should say true
SELECT 'purchase bills fully editable (medicine, pack, batch, payments, order details)' AS check_name,
  (EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'purchase_edit' AND prosrc LIKE '%record_supplier_payment%')
   AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = '_purchase_line_out'))::text AS result;
