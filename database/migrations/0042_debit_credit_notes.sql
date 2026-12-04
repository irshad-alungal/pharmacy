-- =============================================================================
-- 0042 · Version 85 · Debit / Credit Notes (money adjustments without returning goods)
--
--   Distributor side (changes what we owe the distributor, "payables"):
--     dn_distributor       Debit note we issue to a distributor   → we owe less   (DN-1, DN-2 …)
--     cn_from_distributor  Credit note received from distributor → we owe less   (RN-1 …, their note no. kept)
--     dn_from_distributor  Debit note received from distributor  → we owe more   (RN-1 …, their note no. kept)
--   Customer side:
--     cn_customer          Credit note to a customer → customer owes less, or money refunded (Cash / UPI)   (CN-1 …)
--     dn_customer          Debit note to a customer  → customer owes more, or money collected (Cash / UPI)  (DN-1 …)
--
--   Stock is never changed (goods going back still use Returns).
--   Every note posts a balanced entry in the finance ledger (ref_type 'dc_note'), so distributor balances,
--   customer dues, the ledger and the day's expected cash all follow automatically.
--   Distributor notes: Admin only (like purchase returns and payables). Customer notes: Admin and every staff role.
--   Only Admin can cancel a note; cancelling posts the reverse entry (nothing is deleted).
--   Run after 0041. Safe to run more than once.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.dc_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  note_no text NOT NULL,
  series text NOT NULL CHECK (series IN ('DN','CN','RN')),
  seq integer NOT NULL,
  note_type text NOT NULL CHECK (note_type IN ('dn_distributor','cn_from_distributor','dn_from_distributor','cn_customer','dn_customer')),
  party_type text NOT NULL CHECK (party_type IN ('distributor','customer')),
  distributor_id uuid REFERENCES public.distributors(id),
  customer_id uuid REFERENCES public.customers(id),
  party_name text,
  party_note_no text,
  party_note_date date,
  purchase_invoice_id uuid REFERENCES public.purchase_invoices(id),
  sales_invoice_id uuid REFERENCES public.sales_invoices(id),
  bill_no text,
  reason_code text NOT NULL DEFAULT 'other',
  reason text,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  gst_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (gst_rate >= 0 AND gst_rate <= 28),
  taxable_amount numeric(14,2) NOT NULL DEFAULT 0,
  gst_amount numeric(14,2) NOT NULL DEFAULT 0,
  settlement text NOT NULL DEFAULT 'ledger' CHECK (settlement IN ('ledger','cash','upi')),
  note_date date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','cancelled')),
  journal_id uuid,
  cancel_reason text,
  cancelled_by uuid,
  cancelled_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (branch_id, note_no),
  CHECK ((party_type = 'distributor' AND distributor_id IS NOT NULL AND customer_id IS NULL)
      OR (party_type = 'customer' AND distributor_id IS NULL))
);
CREATE INDEX IF NOT EXISTS dc_notes_branch_date_idx ON public.dc_notes(branch_id, note_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS dc_notes_distributor_idx ON public.dc_notes(branch_id, distributor_id);
CREATE INDEX IF NOT EXISTS dc_notes_customer_idx ON public.dc_notes(branch_id, customer_id);
CREATE INDEX IF NOT EXISTS dc_notes_purchase_idx ON public.dc_notes(purchase_invoice_id);
CREATE INDEX IF NOT EXISTS dc_notes_sale_idx ON public.dc_notes(sales_invoice_id);

CREATE TABLE IF NOT EXISTS public.dc_note_counters (
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  series text NOT NULL,
  last_no integer NOT NULL DEFAULT 0,
  PRIMARY KEY (branch_id, series)
);

ALTER TABLE public.dc_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dc_note_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dc_notes, public.dc_note_counters FROM anon, authenticated;
DROP POLICY IF EXISTS dc_notes_select ON public.dc_notes;
CREATE POLICY dc_notes_select ON public.dc_notes FOR SELECT TO authenticated
  USING (branch_id = public.my_branch_id() AND COALESCE(public.my_role(), '') NOT IN ('', 'delivery_person', 'delivery')
         AND (party_type = 'customer' OR COALESCE(public.my_role(), '') IN ('super_admin', 'admin')));
GRANT SELECT ON public.dc_notes TO authenticated;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public._dcn_guard()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public.my_branch_id();
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF COALESCE(public.my_role(), '') NOT IN ('super_admin','admin','admin_staff','pharmacist','billing_staff','billing','inventory_staff','inventory') THEN
    RAISE EXCEPTION 'Not authorised to use debit / credit notes';
  END IF;
  RETURN v_branch;
END;
$$;
REVOKE ALL ON FUNCTION public._dcn_guard() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._dcn_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$ SELECT COALESCE(public.my_role(), '') IN ('super_admin','admin') $$;
REVOKE ALL ON FUNCTION public._dcn_is_admin() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._dcn_label(p_type text)
RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE p_type
  WHEN 'dn_distributor' THEN 'Debit note to distributor'
  WHEN 'cn_from_distributor' THEN 'Credit note from distributor'
  WHEN 'dn_from_distributor' THEN 'Debit note from distributor'
  WHEN 'cn_customer' THEN 'Credit note to customer'
  WHEN 'dn_customer' THEN 'Debit note to customer' ELSE p_type END $$;

CREATE OR REPLACE FUNCTION public._dcn_reason(p_code text)
RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE p_code
  WHEN 'rate_difference' THEN 'Rate difference'
  WHEN 'short_supply' THEN 'Short supply (not received)'
  WHEN 'damaged' THEN 'Damaged / breakage (not returned)'
  WHEN 'expiry_claim' THEN 'Expiry claim'
  WHEN 'scheme' THEN 'Scheme / discount'
  WHEN 'billing_error' THEN 'Billing error'
  WHEN 'overcharged' THEN 'Overcharged on bill'
  WHEN 'discount' THEN 'Discount after billing'
  WHEN 'undercharged' THEN 'Undercharged on bill'
  WHEN 'service' THEN 'Service / delivery charge'
  ELSE 'Other' END $$;

-- Post (or reverse) the finance entry of one note. Inserted directly (like the other automatic postings).
CREATE OR REPLACE FUNCTION public._dcn_post(n public.dc_notes, p_reverse boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_j uuid := gen_random_uuid();
  v_memo text;
  v_party text;
  v_lines jsonb;
  l jsonb;
  v_settle text := CASE n.settlement WHEN 'ledger' THEN 'receivables' ELSE n.settlement END;
BEGIN
  v_party := COALESCE((SELECT name FROM public.distributors WHERE id = n.distributor_id),
                      (SELECT name FROM public.customers WHERE id = n.customer_id), NULLIF(n.party_name, ''), 'Walk-in');
  v_memo := CASE WHEN p_reverse THEN 'Cancelled ' ELSE '' END || public._dcn_label(n.note_type) || ' ' || n.note_no || ' · ' || v_party
            || ' · ' || public._dcn_reason(n.reason_code);
  v_lines := CASE n.note_type
    WHEN 'dn_from_distributor' THEN jsonb_build_array(
      jsonb_build_object('a', 'purchases', 'd', n.amount, 'c', 0),
      jsonb_build_object('a', 'payables', 'd', 0, 'c', n.amount, 'pt', 'distributor', 'pid', n.distributor_id))
    WHEN 'cn_customer' THEN jsonb_build_array(
      jsonb_build_object('a', 'sales_returns', 'd', n.amount, 'c', 0),
      jsonb_build_object('a', v_settle, 'd', 0, 'c', n.amount, 'pt', CASE WHEN n.settlement = 'ledger' THEN 'customer' END,
                         'pid', CASE WHEN n.settlement = 'ledger' THEN n.customer_id END))
    WHEN 'dn_customer' THEN jsonb_build_array(
      jsonb_build_object('a', v_settle, 'd', n.amount, 'c', 0, 'pt', CASE WHEN n.settlement = 'ledger' THEN 'customer' END,
                         'pid', CASE WHEN n.settlement = 'ledger' THEN n.customer_id END),
      jsonb_build_object('a', 'sales', 'd', 0, 'c', n.amount))
    ELSE jsonb_build_array(   -- dn_distributor, cn_from_distributor: we owe the distributor less
      jsonb_build_object('a', 'payables', 'd', n.amount, 'c', 0, 'pt', 'distributor', 'pid', n.distributor_id),
      jsonb_build_object('a', 'purchase_returns', 'd', 0, 'c', n.amount))
  END;
  FOR l IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
    INSERT INTO public.financial_ledger(branch_id, journal_id, account, debit, credit, party_type, party_id, ref_type, ref_id, memo, reversal_of, created_by)
    VALUES (n.branch_id, v_j, l->>'a',
            CASE WHEN p_reverse THEN (l->>'c')::numeric ELSE (l->>'d')::numeric END,
            CASE WHEN p_reverse THEN (l->>'d')::numeric ELSE (l->>'c')::numeric END,
            NULLIF(l->>'pt', ''), NULLIF(l->>'pid', '')::uuid, 'dc_note', n.id, left(v_memo, 300),
            CASE WHEN p_reverse THEN n.journal_id END, auth.uid());
  END LOOP;
  RETURN v_j;
END;
$$;
REVOKE ALL ON FUNCTION public._dcn_post(public.dc_notes, boolean) FROM PUBLIC, anon, authenticated;

-- One note as JSON (list rows and print).
CREATE OR REPLACE FUNCTION public._dcn_json(n public.dc_notes)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT to_jsonb(n) || jsonb_build_object(
    'type_label', public._dcn_label(n.note_type),
    'reason_label', public._dcn_reason(n.reason_code),
    'party', COALESCE(d.name, c.name, NULLIF(n.party_name, ''), 'Walk-in'),
    'party_phone', COALESCE(d.phone, c.phone),
    'party_address', d.address,
    'party_gstin', d.gstin,
    'bill_date', COALESCE(pi.invoice_date::text, (si.created_at AT TIME ZONE 'Asia/Kolkata')::date::text),
    'bill_total', COALESCE(pi.total, si.total),
    'purchase_no', pi.purchase_no,
    'created_by_name', (SELECT full_name FROM public.profiles WHERE id = n.created_by),
    'cancelled_by_name', (SELECT full_name FROM public.profiles WHERE id = n.cancelled_by),
    'can_cancel', n.status = 'posted' AND public._dcn_is_admin())
  FROM (SELECT 1) x
  LEFT JOIN public.distributors d ON d.id = n.distributor_id
  LEFT JOIN public.customers c ON c.id = n.customer_id
  LEFT JOIN public.purchase_invoices pi ON pi.id = n.purchase_invoice_id
  LEFT JOIN public.sales_invoices si ON si.id = n.sales_invoice_id
$$;
REVOKE ALL ON FUNCTION public._dcn_json(public.dc_notes) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------- create
-- p: { note_type, distributor_id, customer_id, party_name, party_note_no, party_note_date, purchase_invoice_id,
--      sales_invoice_id, reason_code, reason, amount, gst_rate, settlement, note_date }
CREATE OR REPLACE FUNCTION public.dc_note_create(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._dcn_guard();
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_type text := p->>'note_type';
  v_party text;
  v_series text;
  v_seq integer;
  v_dist uuid := NULLIF(p->>'distributor_id', '')::uuid;
  v_cust uuid := NULLIF(p->>'customer_id', '')::uuid;
  v_pi uuid := NULLIF(p->>'purchase_invoice_id', '')::uuid;
  v_si uuid := NULLIF(p->>'sales_invoice_id', '')::uuid;
  v_amount numeric := round(COALESCE(NULLIF(p->>'amount', '')::numeric, 0), 2);
  v_rate numeric := COALESCE(NULLIF(p->>'gst_rate', '')::numeric, 0);
  v_settle text := COALESCE(NULLIF(p->>'settlement', ''), 'ledger');
  v_date date := COALESCE(NULLIF(p->>'note_date', '')::date, v_today);
  v_reason text := COALESCE(NULLIF(p->>'reason_code', ''), 'other');
  v_pnote text := NULLIF(trim(COALESCE(p->>'party_note_no', '')), '');
  v_bill_no text;
  v_bill_total numeric;
  v_used numeric;
  v_status text;
  v_bill_cust uuid;
  n public.dc_notes;
BEGIN
  IF v_type NOT IN ('dn_distributor','cn_from_distributor','dn_from_distributor','cn_customer','dn_customer') THEN
    RAISE EXCEPTION 'Choose the type of note';
  END IF;
  v_party := CASE WHEN v_type LIKE '%customer' THEN 'customer' ELSE 'distributor' END;
  v_series := CASE v_type WHEN 'cn_customer' THEN 'CN' WHEN 'dn_distributor' THEN 'DN' WHEN 'dn_customer' THEN 'DN' ELSE 'RN' END;
  IF v_amount <= 0 OR v_amount > 9999999 THEN RAISE EXCEPTION 'Enter the note amount (more than 0)'; END IF;
  IF v_rate NOT IN (0, 5, 12, 18, 28) THEN RAISE EXCEPTION 'GST rate must be 0, 5, 12, 18 or 28 %%'; END IF;
  IF v_date > v_today THEN RAISE EXCEPTION 'The note date cannot be in the future'; END IF;
  IF v_date < v_today - 365 THEN RAISE EXCEPTION 'The note date can be up to one year back only'; END IF;
  IF v_reason NOT IN ('rate_difference','short_supply','damaged','expiry_claim','scheme','billing_error','overcharged','discount','undercharged','service','other') THEN
    v_reason := 'other';
  END IF;
  IF v_reason = 'other' AND COALESCE(trim(p->>'reason'), '') = '' THEN RAISE EXCEPTION 'Write the reason for this note'; END IF;
  IF length(COALESCE(p->>'reason', '')) > 300 THEN RAISE EXCEPTION 'Reason can be up to 300 characters'; END IF;

  IF v_party = 'distributor' AND NOT public._dcn_is_admin() THEN
    RAISE EXCEPTION 'Only Admin can make distributor debit / credit notes';
  END IF;
  IF v_party = 'distributor' THEN
    v_cust := NULL; v_si := NULL; v_settle := 'ledger';
    IF v_dist IS NULL OR NOT EXISTS (SELECT 1 FROM public.distributors WHERE id = v_dist AND branch_id = v_branch) THEN
      RAISE EXCEPTION 'Choose the distributor';
    END IF;
    IF v_type IN ('cn_from_distributor','dn_from_distributor') AND v_pnote IS NULL THEN
      RAISE EXCEPTION 'Enter the distributor''s note number';
    END IF;
    IF v_pi IS NOT NULL THEN
      SELECT supplier_invoice_no, total, status INTO v_bill_no, v_bill_total, v_status
      FROM public.purchase_invoices WHERE id = v_pi AND branch_id = v_branch AND distributor_id = v_dist;
      IF NOT FOUND THEN RAISE EXCEPTION 'This purchase bill does not belong to the chosen distributor'; END IF;
      IF v_status <> 'confirmed' THEN RAISE EXCEPTION 'Choose a confirmed purchase bill'; END IF;
      IF v_type IN ('dn_distributor','cn_from_distributor') THEN
        SELECT COALESCE(sum(amount), 0) INTO v_used FROM public.dc_notes
         WHERE purchase_invoice_id = v_pi AND status = 'posted' AND note_type IN ('dn_distributor','cn_from_distributor');
        IF v_used + v_amount > v_bill_total THEN
          RAISE EXCEPTION 'Notes against bill % would be ₹% — more than the bill total ₹%', v_bill_no, v_used + v_amount, v_bill_total;
        END IF;
      END IF;
    END IF;
  ELSE
    v_dist := NULL; v_pi := NULL;
    IF v_settle NOT IN ('ledger','cash','upi') THEN RAISE EXCEPTION 'Choose how the amount is settled'; END IF;
    IF v_si IS NOT NULL THEN
      SELECT invoice_no, total, status, customer_id INTO v_bill_no, v_bill_total, v_status, v_bill_cust
      FROM public.sales_invoices WHERE id = v_si AND branch_id = v_branch;
      IF NOT FOUND THEN RAISE EXCEPTION 'Bill not found'; END IF;
      IF v_status <> 'final' THEN RAISE EXCEPTION 'Choose a completed (not cancelled) bill'; END IF;
      IF v_cust IS NULL THEN v_cust := v_bill_cust; END IF;
      IF v_bill_cust IS NOT NULL AND v_cust IS DISTINCT FROM v_bill_cust THEN RAISE EXCEPTION 'This bill belongs to another customer'; END IF;
      IF v_type = 'cn_customer' THEN
        SELECT COALESCE(sum(amount), 0) INTO v_used FROM public.dc_notes WHERE sales_invoice_id = v_si AND status = 'posted' AND note_type = 'cn_customer';
        IF v_used + v_amount > v_bill_total THEN
          RAISE EXCEPTION 'Credit notes against bill % would be ₹% — more than the bill total ₹%', v_bill_no, v_used + v_amount, v_bill_total;
        END IF;
      END IF;
    END IF;
    IF v_cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers WHERE id = v_cust AND branch_id = v_branch) THEN
      RAISE EXCEPTION 'Customer not found';
    END IF;
    IF v_settle = 'ledger' AND v_cust IS NULL THEN
      RAISE EXCEPTION 'Choose a saved customer to adjust their dues — or settle by Cash / UPI for a walk-in customer';
    END IF;
  END IF;

  INSERT INTO public.dc_note_counters(branch_id, series, last_no) VALUES (v_branch, v_series, 1)
  ON CONFLICT (branch_id, series) DO UPDATE SET last_no = public.dc_note_counters.last_no + 1
  RETURNING last_no INTO v_seq;

  INSERT INTO public.dc_notes(branch_id, note_no, series, seq, note_type, party_type, distributor_id, customer_id, party_name,
    party_note_no, party_note_date, purchase_invoice_id, sales_invoice_id, bill_no, reason_code, reason, amount, gst_rate,
    taxable_amount, gst_amount, settlement, note_date, created_by)
  VALUES (v_branch, v_series || '-' || v_seq, v_series, v_seq, v_type, v_party, v_dist, v_cust,
    CASE WHEN v_cust IS NULL AND v_dist IS NULL THEN NULLIF(left(trim(COALESCE(p->>'party_name', '')), 80), '') END,
    left(v_pnote, 40), CASE WHEN v_pnote IS NULL THEN NULL ELSE NULLIF(p->>'party_note_date', '')::date END,
    v_pi, v_si, v_bill_no, v_reason, NULLIF(left(trim(COALESCE(p->>'reason', '')), 300), ''), v_amount, v_rate,
    round(v_amount * 100 / (100 + v_rate), 2), v_amount - round(v_amount * 100 / (100 + v_rate), 2), v_settle, v_date, auth.uid())
  RETURNING * INTO n;

  UPDATE public.dc_notes SET journal_id = public._dcn_post(n, false) WHERE id = n.id RETURNING * INTO n;

  INSERT INTO public.audit_logs(branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data, at)
  VALUES (v_branch, auth.uid(), 'dc_note_created', 'dc_note', n.id::text, public._dcn_label(n.note_type), NULL,
          jsonb_build_object('note_no', n.note_no, 'amount', n.amount, 'reason', public._dcn_reason(n.reason_code), 'bill', n.bill_no), now());
  RETURN public._dcn_json(n);
END;
$$;

-- ---------------------------------------------------------------- cancel (Admin)
CREATE OR REPLACE FUNCTION public.dc_note_cancel(p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._dcn_guard(); n public.dc_notes;
BEGIN
  IF NOT public._dcn_is_admin() THEN RAISE EXCEPTION 'Only Admin can cancel a debit / credit note'; END IF;
  IF COALESCE(trim(p_reason), '') = '' THEN RAISE EXCEPTION 'Write why the note is cancelled'; END IF;
  SELECT * INTO n FROM public.dc_notes WHERE id = p_id AND branch_id = v_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Note not found'; END IF;
  IF n.status = 'cancelled' THEN RAISE EXCEPTION 'This note is already cancelled'; END IF;
  PERFORM public._dcn_post(n, true);
  UPDATE public.dc_notes SET status = 'cancelled', cancel_reason = left(trim(p_reason), 300), cancelled_by = auth.uid(), cancelled_at = now()
   WHERE id = p_id RETURNING * INTO n;
  INSERT INTO public.audit_logs(branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data, at)
  VALUES (v_branch, auth.uid(), 'dc_note_cancelled', 'dc_note', n.id::text, left(trim(p_reason), 300),
          jsonb_build_object('note_no', n.note_no, 'amount', n.amount, 'status', 'posted'), jsonb_build_object('status', 'cancelled'), now());
  RETURN public._dcn_json(n);
END;
$$;

-- ---------------------------------------------------------------- read
CREATE OR REPLACE FUNCTION public.dc_note_list(p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_party text DEFAULT NULL,
  p_type text DEFAULT NULL, p_status text DEFAULT NULL, p_search text DEFAULT NULL, p_party_id uuid DEFAULT NULL, p_limit integer DEFAULT 1000)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._dcn_guard(); v_q text := NULLIF(lower(trim(COALESCE(p_search, ''))), '');
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(public._dcn_json(n) ORDER BY n.note_date DESC, n.created_at DESC)
    FROM (
      SELECT x.* FROM public.dc_notes x
      LEFT JOIN public.distributors d ON d.id = x.distributor_id
      LEFT JOIN public.customers c ON c.id = x.customer_id
      WHERE x.branch_id = v_branch
        AND (p_from IS NULL OR x.note_date >= p_from) AND (p_to IS NULL OR x.note_date <= p_to)
        AND (NULLIF(p_party, '') IS NULL OR x.party_type = p_party)
        AND (x.party_type = 'customer' OR public._dcn_is_admin())
        AND (NULLIF(p_type, '') IS NULL OR x.note_type = p_type)
        AND (NULLIF(p_status, '') IS NULL OR x.status = p_status)
        AND (p_party_id IS NULL OR x.distributor_id = p_party_id OR x.customer_id = p_party_id)
        AND (v_q IS NULL OR lower(concat_ws(' ', x.note_no, x.party_note_no, x.bill_no, x.reason, x.party_name, d.name, c.name, c.phone, public._dcn_reason(x.reason_code))) LIKE '%' || v_q || '%')
      ORDER BY x.note_date DESC, x.created_at DESC
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 1000), 1), 5000)
    ) n), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.dc_note_get(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._dcn_guard(); n public.dc_notes; v_shop jsonb;
BEGIN
  SELECT * INTO n FROM public.dc_notes WHERE id = p_id AND branch_id = v_branch AND (party_type = 'customer' OR public._dcn_is_admin());
  IF NOT FOUND THEN RAISE EXCEPTION 'Note not found'; END IF;
  SELECT jsonb_build_object('name', b.name, 'address', concat_ws(', ', nullif(b.address, ''), nullif(b.city, ''), nullif(b.state, ''), nullif(b.pincode, '')),
           'phone', b.phone, 'gstin', b.gstin,
           'drug_licence', (SELECT string_agg(v, ' / ') FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(b.drug_licence_nos) = 'array' THEN b.drug_licence_nos ELSE '[]'::jsonb END) v))
    INTO v_shop FROM public.branches b WHERE b.id = v_branch;
  RETURN public._dcn_json(n) || jsonb_build_object('shop', v_shop);
END;
$$;

-- Counts (everyone) and amounts (Admin only) for the period.
CREATE OR REPLACE FUNCTION public.dc_note_summary(p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._dcn_guard(); v_admin boolean := public._dcn_is_admin(); r jsonb;
BEGIN
  SELECT jsonb_build_object(
    'count', count(*) FILTER (WHERE status = 'posted'),
    'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
    'distributor_count', count(*) FILTER (WHERE status = 'posted' AND party_type = 'distributor'),
    'customer_count', count(*) FILTER (WHERE status = 'posted' AND party_type = 'customer'),
    'payable_less', CASE WHEN v_admin THEN COALESCE(sum(amount) FILTER (WHERE status = 'posted' AND note_type IN ('dn_distributor','cn_from_distributor')), 0) END,
    'payable_more', CASE WHEN v_admin THEN COALESCE(sum(amount) FILTER (WHERE status = 'posted' AND note_type = 'dn_from_distributor'), 0) END,
    'customer_credit', CASE WHEN v_admin THEN COALESCE(sum(amount) FILTER (WHERE status = 'posted' AND note_type = 'cn_customer'), 0) END,
    'customer_debit', CASE WHEN v_admin THEN COALESCE(sum(amount) FILTER (WHERE status = 'posted' AND note_type = 'dn_customer'), 0) END,
    'is_admin', v_admin)
  INTO r FROM public.dc_notes
  WHERE branch_id = v_branch AND (p_from IS NULL OR note_date >= p_from) AND (p_to IS NULL OR note_date <= p_to)
    AND (party_type = 'customer' OR v_admin);
  RETURN r;
END;
$$;

-- Bills to choose from in the form (recent first).
CREATE OR REPLACE FUNCTION public.dc_note_bills(p_party_type text, p_party_id uuid DEFAULT NULL, p_search text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._dcn_guard(); v_q text := NULLIF(lower(trim(COALESCE(p_search, ''))), '');
BEGIN
  IF p_party_type = 'distributor' THEN
    IF p_party_id IS NULL OR NOT public._dcn_is_admin() THEN RETURN '[]'::jsonb; END IF;
    RETURN COALESCE((SELECT jsonb_agg(x ORDER BY x->>'date' DESC) FROM (
      SELECT jsonb_build_object('id', id, 'bill_no', supplier_invoice_no, 'purchase_no', purchase_no, 'date', invoice_date, 'total', total) x
      FROM public.purchase_invoices
      WHERE branch_id = v_branch AND distributor_id = p_party_id AND status = 'confirmed'
        AND (v_q IS NULL OR lower(supplier_invoice_no) LIKE '%' || v_q || '%' OR purchase_no::text = v_q)
      ORDER BY invoice_date DESC, created_at DESC LIMIT 60) s), '[]'::jsonb);
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(x ORDER BY x->>'date' DESC) FROM (
    SELECT jsonb_build_object('id', i.id, 'bill_no', i.invoice_no, 'date', (i.created_at AT TIME ZONE 'Asia/Kolkata')::date, 'total', i.total,
                              'customer_id', i.customer_id, 'customer', c.name, 'phone', c.phone) x
    FROM public.sales_invoices i LEFT JOIN public.customers c ON c.id = i.customer_id
    WHERE i.branch_id = v_branch AND i.status = 'final'
      AND (p_party_id IS NULL OR i.customer_id = p_party_id)
      AND (v_q IS NULL OR lower(i.invoice_no) LIKE '%' || v_q || '%')
    ORDER BY i.created_at DESC LIMIT 60) s), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.dc_note_create(jsonb), public.dc_note_cancel(uuid, text),
  public.dc_note_list(date, date, text, text, text, text, uuid, integer), public.dc_note_get(uuid),
  public.dc_note_summary(date, date), public.dc_note_bills(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dc_note_create(jsonb), public.dc_note_cancel(uuid, text),
  public.dc_note_list(date, date, text, text, text, text, uuid, integer), public.dc_note_get(uuid),
  public.dc_note_summary(date, date), public.dc_note_bills(text, uuid, text) TO authenticated;

-- ---------------------------------------------------------------- customer dues include notes
DO $$
DECLARE f record; v_def text; v_new text;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = 'customer_outstanding' LOOP
    v_def := pg_get_functiondef(f.oid);
    IF position('dc_note' IN v_def) = 0 THEN
      v_new := regexp_replace(v_def, $r$(l\.ref_type\s*=\s*'opening_balance')$r$, $s$l.ref_type IN ('opening_balance', 'dc_note')$s$, 'g');
      IF v_new = v_def THEN RAISE EXCEPTION 'customer_outstanding: could not add debit / credit notes (unexpected definition)'; END IF;
      EXECUTE v_new;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- purchase bill balance includes notes against the bill
DO $$
DECLARE f record; v_def text; v_new text;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = 'purchase_list_v2' LOOP
    v_def := pg_get_functiondef(f.oid);
    IF position('dc_notes' IN v_def) = 0 THEN
      v_new := regexp_replace(v_def,
        $r$(WHERE pr\.purchase_invoice_id = i\.id\), 0\))$r$,
        $s$\1 + COALESCE((SELECT sum(CASE WHEN x.note_type = 'dn_from_distributor' THEN -x.amount ELSE x.amount END) FROM public.dc_notes x WHERE x.purchase_invoice_id = i.id AND x.status = 'posted'), 0)$s$);
      IF v_new <> v_def THEN EXECUTE v_new; ELSE RAISE NOTICE 'purchase_list_v2: bill balance left as it was (unexpected definition)'; END IF;
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------- day's expected cash includes Cash notes
CREATE OR REPLACE FUNCTION public._cash_day_expected(p_branch uuid, p_day date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_open numeric; v_sales numeric := 0; v_rec numeric := 0; v_ref numeric := 0; v_exp numeric := 0; v_sup numeric := 0;
  v_dn numeric := 0; v_cn numeric := 0;
BEGIN
  SELECT amount INTO v_open FROM public.daily_cash_openings WHERE branch_id = p_branch AND opening_date = p_day;
  SELECT COALESCE(sum(p.amount), 0) INTO v_sales FROM public.payments p JOIN public.sales_invoices i ON i.id = p.invoice_id
   WHERE i.branch_id = p_branch AND i.status = 'final' AND p.method = 'cash' AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date = p_day;
  IF to_regclass('public.customer_receipts') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(sum(amount), 0) FROM public.customer_receipts WHERE branch_id = $1 AND status = 'posted' AND method = 'cash'
             AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = $2$q$ INTO v_rec USING p_branch, p_day;
  END IF;
  SELECT COALESCE(sum(total), 0) INTO v_ref FROM public.sales_returns
   WHERE branch_id = p_branch AND refund_method = 'cash' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_day;
  IF to_regclass('public.expenses') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(sum(amount), 0) FROM public.expenses WHERE branch_id = $1 AND status = 'posted' AND payment_method = 'cash' AND expense_date = $2$q$
      INTO v_exp USING p_branch, p_day;
  END IF;
  IF to_regclass('public.supplier_payments') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(sum(amount), 0) FROM public.supplier_payments WHERE branch_id = $1 AND status = 'posted' AND method = 'cash'
             AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = $2$q$ INTO v_sup USING p_branch, p_day;
  END IF;
  SELECT COALESCE(sum(amount) FILTER (WHERE note_type = 'dn_customer'), 0), COALESCE(sum(amount) FILTER (WHERE note_type = 'cn_customer'), 0)
    INTO v_dn, v_cn FROM public.dc_notes
   WHERE branch_id = p_branch AND status = 'posted' AND settlement = 'cash' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_day;
  RETURN jsonb_build_object('opening', v_open, 'cash_in', round(v_sales + v_rec + v_dn, 2), 'cash_out', round(v_ref + v_exp + v_sup + v_cn, 2),
    'expected', CASE WHEN v_open IS NULL THEN NULL ELSE round(v_open + v_sales + v_rec + v_dn - v_ref - v_exp - v_sup - v_cn, 2) END);
END;
$$;
REVOKE ALL ON FUNCTION public._cash_day_expected(uuid, date) FROM PUBLIC, anon, authenticated;

-- Check: every row should say true
SELECT 'dc_notes table and functions' AS check_name,
       (to_regclass('public.dc_notes') IS NOT NULL AND (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname IN ('dc_note_create','dc_note_cancel','dc_note_list','dc_note_get','dc_note_summary','dc_note_bills')) = 6)::text AS result
UNION ALL
SELECT 'customer dues include notes',
       EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
               AND p.proname = 'customer_outstanding' AND p.prosrc LIKE '%dc_note%')::text;
