-- =============================================================================
-- 0059 · Paid date on purchase bills · Daily Report "Medicine Purchase Today" = bills PAID that day
--
--   • supplier_payments.paid_date — the day the supplier was actually paid. Old payments are
--     filled from the day they were recorded, so nothing changes for past reports.
--   • Purchases → New purchase bill, Purchases → Record payment, Purchases → Edit bill and
--     Distributors / Finance payments can all choose the paid date (not in the future).
--   • daily_report(p_date): "Medicine Purchase Today" now adds up only the payments made against
--     purchase bills whose paid date is that day (the paid amount, not the bill total). A bill
--     entered today but paid on another day is counted on the paid day. Unpaid / credit bills
--     are not counted until they are paid.
--   • Cash in hand / Day Close still follow the day the payment was recorded (unchanged).
-- Run after 0058. Safe to run more than once.
-- =============================================================================

ALTER TABLE public.supplier_payments ADD COLUMN IF NOT EXISTS paid_date date;
UPDATE public.supplier_payments SET paid_date = (created_at AT TIME ZONE 'Asia/Kolkata')::date WHERE paid_date IS NULL;
ALTER TABLE public.supplier_payments ALTER COLUMN paid_date SET DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date);
CREATE INDEX IF NOT EXISTS supplier_payments_branch_paid_date_idx ON public.supplier_payments (branch_id, paid_date) WHERE status = 'posted';

-- one signature only (the new one has p_paid_date with a default, so existing callers keep working)
DROP FUNCTION IF EXISTS public.record_supplier_payment(uuid, numeric, text, text, text, uuid);

CREATE OR REPLACE FUNCTION public.record_supplier_payment(
  p_distributor uuid,
  p_amount numeric,
  p_method text,
  p_reference text DEFAULT NULL::text,
  p_note text DEFAULT NULL::text,
  p_purchase uuid DEFAULT NULL::uuid,
  p_paid_date date DEFAULT NULL::date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_distributor public.distributors%rowtype;
  v_id uuid;
  v_no text;
  v_journal uuid;
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_paid_date date := COALESCE(p_paid_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN
    RAISE EXCEPTION 'Login and active branch required';
  END IF;

  IF COALESCE(public.my_role(),'') NOT IN ('super_admin','admin') THEN
    RAISE EXCEPTION 'Not authorised';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0
     OR p_method NOT IN ('cash','upi') THEN
    RAISE EXCEPTION 'Enter a positive amount and choose Cash or UPI';
  END IF;

  SELECT * INTO v_distributor
  FROM public.distributors
  WHERE id = p_distributor AND branch_id = v_branch AND active = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Distributor not found or inactive in this branch';
  END IF;

  IF p_purchase IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.purchase_invoices
    WHERE id = p_purchase
      AND branch_id = v_branch
      AND distributor_id = p_distributor
  ) THEN
    RAISE EXCEPTION 'Purchase invoice does not belong to this distributor and branch';
  END IF;

  IF v_paid_date > v_today THEN RAISE EXCEPTION 'The paid date cannot be in the future'; END IF;
  IF v_paid_date < v_today - 400 THEN RAISE EXCEPTION 'Choose a paid date within the last 400 days'; END IF;

  v_no := public.finance_next_doc('SP');

  INSERT INTO public.supplier_payments (
    branch_id,payment_no,distributor_id,purchase_invoice_id,
    amount,method,reference,note,created_by,paid_date
  )
  VALUES (
    v_branch,v_no,p_distributor,p_purchase,p_amount,p_method,
    NULLIF(TRIM(p_reference),''),NULLIF(TRIM(p_note),''),auth.uid(),v_paid_date
  )
  RETURNING id INTO v_id;

  v_journal := public.post_journal(
    'supplier_payment',v_id,
    'Payment ' || v_no || ' to ' || v_distributor.name,
    jsonb_build_array(
      jsonb_build_object(
        'account','payables','debit',p_amount,'credit',0,
        'party_type','distributor','party_id',p_distributor
      ),
      jsonb_build_object(
        'account',p_method,'debit',0,'credit',p_amount
      )
    )
  );

  UPDATE public.supplier_payments
  SET journal_id = v_journal
  WHERE id = v_id AND branch_id = v_branch;

  INSERT INTO public.audit_logs (
    branch_id,user_id,action,entity_type,entity_id,reason,
    before_data,after_data,at
  )
  VALUES (
    v_branch,auth.uid(),'supplier_payment_recorded',
    'supplier_payment',v_id::text,'Supplier payment',NULL,
    jsonb_build_object(
      'payment_no',v_no,'distributor_id',p_distributor,
      'amount',p_amount,'method',p_method,'paid_date',v_paid_date
    ),now()
  );

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_supplier_payment(uuid, numeric, text, text, text, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_supplier_payment(uuid, numeric, text, text, text, uuid, date) TO authenticated;

-- New purchase bill: payment.paid_date
CREATE OR REPLACE FUNCTION public.confirm_purchase_v2(
  p_header jsonb, p_items jsonb, p_payment jsonb DEFAULT NULL, p_draft uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._purchase_assert_writer();
  it jsonb;
  m public.medicines%ROWTYPE;
  b public.medicine_batches%ROWTYPE;
  inv uuid; bid uuid; pid uuid;
  v_dist uuid := nullif(p_header->>'distributor_id','')::uuid;
  v_no text := trim(COALESCE(p_header->>'invoice_no',''));
  v_date date := COALESCE(nullif(p_header->>'invoice_date','')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_disc numeric := round(COALESCE(nullif(p_header->>'discount','')::numeric, 0), 2);
  v_freight numeric := round(COALESCE(nullif(p_header->>'freight','')::numeric, 0), 2);
  v_round numeric := round(COALESCE(nullif(p_header->>'round_off','')::numeric, 0), 2);
  q numeric; fq numeric; pk numeric; pr numeric; tr numeric; ld numeric; net numeric; v_mrp numeric;
  bn text; ex date;
  sub numeric := 0; tx numeric := 0; tot numeric;
  v_pay numeric; v_lines int := 0;
BEGIN
  IF v_dist IS NULL OR NOT EXISTS (SELECT 1 FROM public.distributors WHERE id = v_dist AND branch_id = v_branch AND active) THEN
    RAISE EXCEPTION 'Distributor missing or inactive in this branch';
  END IF;
  IF v_no = '' THEN RAISE EXCEPTION 'Supplier invoice number required'; END IF;
  IF EXISTS (SELECT 1 FROM public.purchase_invoices WHERE branch_id = v_branch AND distributor_id = v_dist
             AND lower(trim(supplier_invoice_no)) = lower(v_no)) THEN
    RAISE EXCEPTION 'Supplier invoice % from this distributor is already posted', v_no;
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'No purchase items'; END IF;
  IF jsonb_array_length(p_items) > 500 THEN RAISE EXCEPTION 'Too many purchase lines'; END IF;
  IF v_disc < 0 OR v_freight < 0 THEN RAISE EXCEPTION 'Discount and freight cannot be negative'; END IF;
  IF abs(v_round) > 100 THEN RAISE EXCEPTION 'Round off must be within ±100'; END IF;

  INSERT INTO public.purchase_invoices (branch_id, distributor_id, supplier_invoice_no, invoice_date, discount, freight,
    notes, created_by, due_date, order_no, order_date, payment_terms, round_off, printed_total)
  VALUES (v_branch, v_dist, v_no, v_date, v_disc, v_freight, nullif(trim(p_header->>'notes'),''), auth.uid(),
    nullif(p_header->>'due_date','')::date, nullif(trim(p_header->>'order_no'),''), nullif(p_header->>'order_date','')::date,
    nullif(p_header->>'payment_terms',''), v_round, nullif(p_header->>'printed_total','')::numeric)
  RETURNING id INTO inv;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO m FROM public.medicines WHERE id = nullif(it->>'medicine_id','')::uuid AND branch_id = v_branch AND active FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Medicine not found or inactive in this branch'; END IF;

    q  := COALESCE(nullif(it->>'qty','')::numeric, 0);
    fq := COALESCE(nullif(it->>'free_qty','')::numeric, 0);
    pk := COALESCE(nullif(it->>'pack','')::numeric, 1);
    pr := nullif(it->>'price','')::numeric;
    tr := nullif(it->>'tax_rate','')::numeric;
    ld := COALESCE(nullif(it->>'discount','')::numeric, 0);
    v_mrp := nullif(it->>'mrp','')::numeric;
    bn := trim(COALESCE(it->>'batch_no',''));
    ex := nullif(it->>'expiry','')::date;

    IF bn = '' THEN RAISE EXCEPTION 'Batch number required for %', m.name; END IF;
    IF q <= 0 OR fq < 0 OR pk <= 0 OR pk <> trunc(pk) OR pr IS NULL OR pr < 0 OR tr IS NULL OR tr < 0 OR tr > 40 OR ld < 0
       OR (v_mrp IS NOT NULL AND v_mrp < 0) THEN
      RAISE EXCEPTION 'Invalid quantity, pack, price, tax or discount for %', m.name;
    END IF;
    IF ex IS NULL OR ex <= (now() AT TIME ZONE 'Asia/Kolkata')::date THEN
      RAISE EXCEPTION 'Batch % of % is expired or has no expiry', bn, m.name;
    END IF;

    net := round(q * pr - ld, 2);
    IF net < 0 THEN RAISE EXCEPTION 'Line discount exceeds line amount for %', m.name; END IF;
    sub := sub + net;
    tx := tx + round(net * tr / 100, 2);

    SELECT * INTO b FROM public.medicine_batches WHERE branch_id = v_branch AND medicine_id = m.id AND batch_no = bn FOR UPDATE;
    IF FOUND THEN
      IF b.expiry <> ex THEN RAISE EXCEPTION 'Batch % of % already exists with a different expiry (%)', bn, m.name, b.expiry; END IF;
      UPDATE public.medicine_batches SET
        qty = qty + (q + fq) * pk,
        mrp = COALESCE(round(v_mrp / pk, 2), mrp),
        tax_rate = tr,
        unit_cost = round(net / (q * pk), 4),
        pack_size = pk
      WHERE id = b.id;
      bid := b.id;
    ELSE
      INSERT INTO public.medicine_batches (branch_id, medicine_id, batch_no, expiry, qty, quarantined, unit_cost, mrp, tax_rate, pack_size, pack_qty)
      VALUES (v_branch, m.id, bn, ex, (q + fq) * pk, false, round(net / (q * pk), 4), round(v_mrp / pk, 2), tr, pk, q + fq)
      RETURNING id INTO bid;
    END IF;

    -- fifo_create_purchase_layer (trigger) creates the paid cost layer for base_qty.
    INSERT INTO public.purchase_items (branch_id, invoice_id, medicine_id, batch_id, qty, unit_id, unit_factor, base_qty,
      unit_price, tax_rate, line_discount, line_net, free_qty, free_base_qty, mrp, hsn, rate_mode)
    VALUES (v_branch, inv, m.id, bid, q, NULL, pk, q * pk, pr, tr, ld, net,
      CASE WHEN fq > 0 THEN fq END, CASE WHEN fq > 0 THEN fq * pk END, v_mrp,
      nullif(trim(it->>'hsn'),''), nullif(it->>'rate_mode',''))
    RETURNING id INTO pid;

    IF fq > 0 THEN
      INSERT INTO public.inventory_cost_layers (branch_id, medicine_id, batch_id, purchase_item_id, layer_type,
        received_qty, remaining_qty, unit_cost, received_at)
      VALUES (v_branch, m.id, bid, pid, 'free', fq * pk, fq * pk, 0, now());
    END IF;

    INSERT INTO public.stock_movements (branch_id, medicine_id, batch_id, movement_type, qty, ref_type, ref_id, created_by, reason)
    VALUES (v_branch, m.id, bid, 'purchase_in', (q + fq) * pk, 'purchase_invoice', inv, auth.uid(),
      CASE WHEN fq > 0 THEN format('Purchase incl. %s free', fq * pk) ELSE 'Purchase' END);

    UPDATE public.medicines SET
      purchase_price = round(pr / pk, 2),
      -- New medicines created from the purchase screen start with MRP 0: take it from the bill.
      mrp = CASE WHEN mrp = 0 AND v_mrp > 0 THEN round(v_mrp / pk, 2) ELSE mrp END,
      selling_price = CASE WHEN mrp = 0 AND v_mrp > 0 THEN round(v_mrp / pk, 2) ELSE selling_price END,
      tax_rate = CASE WHEN mrp = 0 THEN tr ELSE tax_rate END
    WHERE id = m.id AND branch_id = v_branch;
    v_lines := v_lines + 1;
  END LOOP;

  tot := round(sub + tx - v_disc + v_freight + v_round, 2);
  IF tot < 0 THEN RAISE EXCEPTION 'Discount exceeds invoice total'; END IF;

  -- finance_purchase_invoice_trg posts the purchase journal on this update.
  UPDATE public.purchase_invoices SET subtotal = sub, tax = tx, total = tot WHERE id = inv;

  v_pay := round(COALESCE(nullif(p_payment->>'amount','')::numeric, 0), 2);
  IF v_pay > 0 THEN
    IF COALESCE(public.my_role(), '') NOT IN ('super_admin','admin') THEN
      RAISE EXCEPTION 'Only an admin can record a supplier payment';
    END IF;
    IF v_pay > tot THEN RAISE EXCEPTION 'Payment (%) exceeds the invoice total (%)', v_pay, tot; END IF;
    PERFORM public.record_supplier_payment(v_dist, v_pay, COALESCE(p_payment->>'method','cash'),
      nullif(trim(p_payment->>'reference'),''), 'Paid with purchase ' || v_no, inv,
      COALESCE(nullif(p_payment->>'paid_date','')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date));
  END IF;

  IF p_draft IS NOT NULL THEN
    DELETE FROM public.purchase_drafts WHERE id = p_draft AND branch_id = v_branch;
  END IF;

  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data, at)
  VALUES (v_branch, auth.uid(), 'purchase_confirmed', 'purchase_invoice', inv::text, 'Purchase stock-in (v2)', NULL,
    jsonb_build_object('invoice_id', inv, 'total', tot, 'distributor_id', v_dist, 'lines', v_lines, 'paid', v_pay), now());
  RETURN inv;
END;
$$;

-- Purchase bill view: payments show their paid date
CREATE OR REPLACE FUNCTION public.purchase_detail(p_invoice uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_role text := COALESCE(public.my_role(), '');
  v_admin boolean;
  inv public.purchase_invoices%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF v_role NOT IN ('super_admin','admin','pharmacist','inventory_staff','inventory') THEN RAISE EXCEPTION 'Not authorised'; END IF;
  v_admin := v_role IN ('super_admin','admin');
  SELECT * INTO inv FROM public.purchase_invoices WHERE id = p_invoice AND branch_id = v_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found in this branch'; END IF;
  RETURN jsonb_build_object(
    'invoice', jsonb_build_object('id', inv.id, 'supplier_invoice_no', inv.supplier_invoice_no, 'invoice_date', inv.invoice_date,
       'status', inv.status, 'notes', inv.notes, 'due_date', inv.due_date, 'order_no', inv.order_no, 'order_date', inv.order_date,
       'payment_terms', inv.payment_terms, 'created_at', inv.created_at,
       'distributor', (SELECT jsonb_build_object('id', d.id, 'name', d.name, 'phone', d.phone, 'gstin', d.gstin) FROM public.distributors d WHERE d.id = inv.distributor_id),
       'created_by', (SELECT full_name FROM public.profiles WHERE id = inv.created_by),
       'subtotal', CASE WHEN v_admin THEN inv.subtotal END, 'tax', CASE WHEN v_admin THEN inv.tax END,
       'discount', CASE WHEN v_admin THEN inv.discount END, 'freight', CASE WHEN v_admin THEN inv.freight END,
       'round_off', CASE WHEN v_admin THEN inv.round_off END, 'total', CASE WHEN v_admin THEN inv.total END,
       'printed_total', CASE WHEN v_admin THEN inv.printed_total END,
       'balance', CASE WHEN v_admin THEN inv.total - COALESCE((SELECT sum(sp.amount) FROM public.supplier_payments sp
                    WHERE sp.purchase_invoice_id = inv.id AND sp.status = 'posted'), 0) END),
    'items', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
       'medicine', m.name, 'strength', m.strength, 'batch_no', b.batch_no, 'expiry', b.expiry,
       'qty', pi.qty, 'free_qty', pi.free_qty, 'pack', pi.unit_factor, 'stock_units', pi.base_qty + COALESCE(pi.free_base_qty, 0),
       'hsn', pi.hsn, 'mrp', pi.mrp, 'tax_rate', pi.tax_rate,
       'unit_price', CASE WHEN v_admin THEN pi.unit_price END, 'line_discount', CASE WHEN v_admin THEN pi.line_discount END,
       'line_net', CASE WHEN v_admin THEN pi.line_net END) ORDER BY m.name), '[]'::jsonb)
       FROM public.purchase_items pi JOIN public.medicines m ON m.id = pi.medicine_id
       JOIN public.medicine_batches b ON b.id = pi.batch_id WHERE pi.invoice_id = inv.id),
    'payments', CASE WHEN v_admin THEN (SELECT COALESCE(jsonb_agg(jsonb_build_object('payment_no', sp.payment_no, 'amount', sp.amount,
       'method', sp.method, 'reference', sp.reference, 'status', sp.status, 'created_at', sp.created_at,
       'paid_date', COALESCE(sp.paid_date, (sp.created_at AT TIME ZONE 'Asia/Kolkata')::date)) ORDER BY sp.created_at), '[]'::jsonb)
       FROM public.supplier_payments sp WHERE sp.purchase_invoice_id = inv.id) ELSE '[]'::jsonb END,
    'documents', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', pd.id, 'file_name', pd.file_name, 'mime', pd.mime,
       'path', pd.path, 'size_bytes', pd.size_bytes, 'created_at', pd.created_at) ORDER BY pd.created_at), '[]'::jsonb)
       FROM public.purchase_documents pd WHERE pd.purchase_invoice_id = inv.id AND pd.status = 'active'),
    'can_see_costs', v_admin);
END;
$$;

-- Edit purchase bill: load + save payments with paid date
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
        'reference', reference, 'created_at', created_at,
        'paid_date', COALESCE(paid_date, (created_at AT TIME ZONE 'Asia/Kolkata')::date)) ORDER BY created_at)
      FROM public.supplier_payments WHERE purchase_invoice_id = inv.id AND status = 'posted'), '[]'::jsonb),
    'paid', v_paid, 'notes_total', v_notes,
    'can_change_distributor', v_notes = 0,
    'blocked', CASE WHEN inv.status <> 'confirmed' THEN 'This purchase bill is ' || inv.status || ' and cannot be edited.'
                    WHEN v_ret IS NOT NULL THEN 'This bill has a purchase return (' || v_ret || '). Edit or delete the return first, then edit the bill.' END);
END;
$$;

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
        pm := jsonb_build_object('amount', sp.amount, 'method', sp.method, 'reference', sp.reference, 'paid_date', sp.paid_date);  -- distributor change: move the payment
      ELSIF pm IS NOT NULL AND v_dist = inv.distributor_id AND round((pm->>'amount')::numeric, 2) = sp.amount
            AND pm->>'method' = sp.method AND COALESCE(NULLIF(trim(pm->>'reference'), ''), '') = COALESCE(sp.reference, '')
            AND (NULLIF(pm->>'paid_date', '') IS NULL OR NULLIF(pm->>'paid_date', '')::date = COALESCE(sp.paid_date, (sp.created_at AT TIME ZONE 'Asia/Kolkata')::date)) THEN
        v_keep_pay := v_keep_pay || sp.id;
        CONTINUE;
      END IF;
      PERFORM public.reverse_supplier_payment(sp.id, 'Purchase bill ' || v_no || ' edited: ' || v_reason);
      IF pm IS NOT NULL AND jsonb_typeof(p->'payments') IS DISTINCT FROM 'array' THEN
        PERFORM public.record_supplier_payment(v_dist, sp.amount, sp.method, sp.reference, 'Purchase ' || v_no || ' (moved to new distributor)', inv.id, sp.paid_date);
      END IF;
    END LOOP;
    IF jsonb_typeof(p->'payments') = 'array' THEN
      FOR pm IN SELECT value FROM jsonb_array_elements(p->'payments') LOOP
        CONTINUE WHEN NULLIF(pm->>'id', '') IS NOT NULL AND (pm->>'id')::uuid = ANY (v_keep_pay);
        v_amount := round(COALESCE(NULLIF(pm->>'amount', '')::numeric, 0), 2);
        CONTINUE WHEN v_amount = 0;
        IF v_amount < 0 OR COALESCE(pm->>'method', '') NOT IN ('cash', 'upi') THEN RAISE EXCEPTION 'Each payment needs a positive amount and Cash or UPI'; END IF;
        PERFORM public.record_supplier_payment(v_dist, v_amount, pm->>'method', NULLIF(trim(COALESCE(pm->>'reference', '')), ''), 'Purchase ' || v_no, inv.id,
          COALESCE(NULLIF(pm->>'paid_date', '')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date));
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
     'payments', (SELECT jsonb_agg(jsonb_build_object('payment_no', payment_no, 'amount', amount, 'method', method, 'reference', reference, 'paid_date', paid_date)) FROM public.supplier_payments WHERE purchase_invoice_id = inv.id AND status = 'posted'))
  INTO v_after FROM public.purchase_invoices x WHERE x.id = inv.id;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data, at)
  VALUES (v_branch, auth.uid(), 'purchase_edited', 'purchase_invoice', inv.id::text, left(v_reason, 500), v_before, v_after, now());
  RETURN jsonb_build_object('id', inv.id, 'invoice_no', v_no, 'total', tot, 'old_total', inv.total, 'paid', v_paid, 'journal_id', v_j,
    'distributor_id', v_dist, 'invoice_date', v_date);
END;
$$;

-- Daily Sales & Expense Report
CREATE OR REPLACE FUNCTION public.daily_report(p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._dr_admin();
  v_sales jsonb; v_exp jsonb; v_exp_list jsonb; v_cash jsonb; v_add jsonb; v_rep jsonb; v_close jsonb; v_mv jsonb;
  v_bills int; v_total numeric;
  v_cash_sales numeric; v_cash_rec numeric; v_cash_dn numeric; v_mi numeric; v_mo numeric;
  v_cash_exp numeric; v_cash_sup numeric; v_cash_ref numeric; v_cash_cn numeric; v_open numeric;
BEGIN
  IF p_date IS NULL THEN RAISE EXCEPTION 'Choose a date'; END IF;
  -- 1 · sales, by how they were paid (wallet is saved as UPI)
  SELECT count(*), COALESCE(sum(i.total), 0) INTO v_bills, v_total
  FROM public.sales_invoices i WHERE i.branch_id = v_branch AND i.status = 'final' AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date;
  SELECT jsonb_build_object(
      'cash', COALESCE(sum(p.amount) FILTER (WHERE p.method = 'cash'), 0),
      'upi', COALESCE(sum(p.amount) FILTER (WHERE p.method IN ('upi', 'wallet')), 0),
      'card', COALESCE(sum(p.amount) FILTER (WHERE p.method = 'card'), 0),
      'credit', COALESCE(sum(p.amount) FILTER (WHERE p.method = 'credit'), 0),
      'other', COALESCE(sum(p.amount) FILTER (WHERE p.method NOT IN ('cash', 'upi', 'wallet', 'card', 'credit')), 0))
    INTO v_sales
  FROM public.payments p JOIN public.sales_invoices i ON i.id = p.invoice_id
  WHERE i.branch_id = v_branch AND i.status = 'final' AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date;
  v_sales := v_sales || jsonb_build_object('total', round(v_total, 2), 'bills', v_bills);

  -- 2 · expenses (posted), by report line
  WITH e AS (
    SELECT x.amount, x.payment_method, x.description, x.expense_no, c.name AS category, public._expense_head_of(v_branch, c.id, c.name) AS head
    FROM public.expenses x JOIN public.expense_categories c ON c.id = x.category_id
    WHERE x.branch_id = v_branch AND x.status = 'posted' AND x.expense_date = p_date)
  SELECT jsonb_build_object(
      'staff', COALESCE(sum(amount) FILTER (WHERE head = 'staff'), 0), 'food', COALESCE(sum(amount) FILTER (WHERE head = 'food'), 0),
      'transport', COALESCE(sum(amount) FILTER (WHERE head = 'transport'), 0), 'shop', COALESCE(sum(amount) FILTER (WHERE head = 'shop'), 0),
      'other', COALESCE(sum(amount) FILTER (WHERE head = 'other'), 0), 'total', COALESCE(sum(amount), 0), 'count', count(*)),
    COALESCE(jsonb_agg(jsonb_build_object('no', expense_no, 'category', category, 'head', head, 'description', description,
                                          'amount', amount, 'method', payment_method) ORDER BY head, category), '[]'::jsonb)
    INTO v_exp, v_exp_list FROM e;
  v_exp := v_exp || jsonb_build_object('items', v_exp_list);

  -- 3 · cash
  SELECT amount INTO v_open FROM public.daily_cash_openings WHERE branch_id = v_branch AND opening_date = p_date;
  v_cash_sales := (v_sales->>'cash')::numeric;
  SELECT COALESCE(sum(amount), 0) INTO v_cash_rec FROM public.customer_receipts
   WHERE branch_id = v_branch AND status = 'posted' AND method = 'cash' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date;
  SELECT COALESCE(sum(amount) FILTER (WHERE note_type = 'dn_customer'), 0), COALESCE(sum(amount) FILTER (WHERE note_type = 'cn_customer'), 0)
    INTO v_cash_dn, v_cash_cn FROM public.dc_notes
   WHERE branch_id = v_branch AND status = 'posted' AND settlement = 'cash' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date;
  SELECT COALESCE(sum(amount), 0) INTO v_cash_exp FROM public.expenses WHERE branch_id = v_branch AND status = 'posted' AND payment_method = 'cash' AND expense_date = p_date;
  SELECT COALESCE(sum(amount), 0) INTO v_cash_sup FROM public.supplier_payments
   WHERE branch_id = v_branch AND status = 'posted' AND method = 'cash' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date;
  SELECT COALESCE(sum(total), 0) INTO v_cash_ref FROM public.sales_returns
   WHERE branch_id = v_branch AND refund_method = 'cash' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date;
  SELECT cash_in, cash_out INTO v_mi, v_mo FROM public._cash_mv_net(v_branch, p_date);
  v_mv := public.cash_movements_for_day(p_date);
  SELECT jsonb_build_object('amount', c.amount, 'by', pr.full_name, 'at', c.created_at, 'note', c.note) INTO v_close
  FROM public.daily_cash_closings c LEFT JOIN public.profiles pr ON pr.id = c.created_by WHERE c.branch_id = v_branch AND c.closing_date = p_date;
  v_cash := jsonb_build_object(
    'opening', v_open,
    'received', round(v_cash_sales + v_cash_rec + v_cash_dn + v_mi, 2),
    'received_parts', jsonb_build_object('sales', v_cash_sales, 'receipts', v_cash_rec, 'debit_notes', v_cash_dn, 'added', v_mi),
    'expenses', round(v_cash_exp + v_cash_sup + v_cash_ref + v_cash_cn, 2),
    'expenses_parts', jsonb_build_object('expenses', v_cash_exp, 'suppliers', v_cash_sup, 'refunds', v_cash_ref, 'credit_notes', v_cash_cn),
    'moved_out', v_mo, 'moved_in', v_mi, 'movements', v_mv,
    'expected', CASE WHEN v_open IS NULL THEN NULL ELSE round(v_open + v_cash_sales + v_cash_rec + v_cash_dn + v_mi - v_cash_exp - v_cash_sup - v_cash_ref - v_cash_cn - v_mo, 2) END,
    'counted', v_close);

  -- 4 · additional
  v_add := jsonb_build_object(
    -- Medicine Purchase Today = purchase bills PAID on this date (supplier_payments.paid_date), not bills merely entered today
    'purchases', (SELECT COALESCE(sum(sp.amount), 0) FROM public.supplier_payments sp JOIN public.purchase_invoices pi ON pi.id = sp.purchase_invoice_id
                  WHERE sp.branch_id = v_branch AND sp.status = 'posted' AND COALESCE(pi.status, '') NOT IN ('cancelled', 'draft')
                    AND COALESCE(sp.paid_date, (sp.created_at AT TIME ZONE 'Asia/Kolkata')::date) = p_date),
    'purchase_bills', (SELECT count(DISTINCT sp.purchase_invoice_id) FROM public.supplier_payments sp JOIN public.purchase_invoices pi ON pi.id = sp.purchase_invoice_id
                  WHERE sp.branch_id = v_branch AND sp.status = 'posted' AND COALESCE(pi.status, '') NOT IN ('cancelled', 'draft')
                    AND COALESCE(sp.paid_date, (sp.created_at AT TIME ZONE 'Asia/Kolkata')::date) = p_date),
    'credit_given', (v_sales->>'credit')::numeric,
    'credit_received', (SELECT COALESCE(sum(amount), 0) FROM public.customer_receipts
                  WHERE branch_id = v_branch AND status = 'posted' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date),
    'returns', (SELECT COALESCE(sum(total), 0) FROM public.sales_returns WHERE branch_id = v_branch AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date),
    'return_count', (SELECT count(*) FROM public.sales_returns WHERE branch_id = v_branch AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date),
    'supplier_paid', (SELECT COALESCE(sum(amount), 0) FROM public.supplier_payments
                  WHERE branch_id = v_branch AND status = 'posted' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date));

  SELECT jsonb_build_object('remarks', r.remarks, 'prepared_by', r.prepared_by, 'updated_at', r.updated_at, 'updated_by', pr.full_name) INTO v_rep
  FROM public.daily_reports r LEFT JOIN public.profiles pr ON pr.id = r.updated_by WHERE r.branch_id = v_branch AND r.report_date = p_date;

  RETURN jsonb_build_object(
    'date', p_date, 'branch', (SELECT name FROM public.branches WHERE id = v_branch),
    'sales', v_sales, 'expenses', v_exp, 'cash', v_cash, 'additional', v_add,
    'summary', jsonb_build_object('sales', round(v_total, 2), 'expenses', (v_exp->>'total')::numeric,
                                  'net_cash', COALESCE((v_close->>'amount')::numeric, (v_cash->>'expected')::numeric)),
    'report', COALESCE(v_rep, '{}'::jsonb),
    'me', (SELECT full_name FROM public.profiles WHERE id = auth.uid()),
    'generated_at', now());
END $$;

REVOKE ALL ON FUNCTION public.confirm_purchase_v2(jsonb, jsonb, jsonb, uuid), public.purchase_detail(uuid),
  public.purchase_edit_load(uuid), public.purchase_edit(uuid, jsonb), public.daily_report(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_purchase_v2(jsonb, jsonb, jsonb, uuid), public.purchase_detail(uuid),
  public.purchase_edit_load(uuid), public.purchase_edit(uuid, jsonb), public.daily_report(date) TO authenticated;

NOTIFY pgrst, 'reload schema';

-- Check: should say true
SELECT 'purchase paid date' AS check_name,
  (EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'supplier_payments' AND column_name = 'paid_date')
   AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'daily_report' AND prosrc LIKE '%paid_date%'))::text AS result;
