-- =============================================================================
-- 0058 · Version 99.9 · Daily Sales & Expense Report (Reports → Daily Report, PDF)
--
--   New things the report needs, and where they are collected:
--     • Expense report heads — every expense category belongs to one of the five lines of the
--       report: Staff / Other Payments, Tea / Food, Transport, Shop Expenses, Other Expenses.
--       Expenses → Manage categories (or the Daily Report) sets it; until then it is guessed from
--       the category name (salary → Staff, tea/food → Tea / Food, auto/fuel → Transport,
--       rent/electricity/cleaning → Shop, the rest → Other). Table expense_report_heads.
--     • Cash deposited / withdrawn — new cash_movements: deposited to bank, taken by owner,
--       cash added from bank, cash added by owner. Posted to the ledger, counted in Day Close
--       expected cash and in the Finance cash book. Recorded from Billing → Close Day, Finance or
--       the Daily Report.
--     • Remarks and "Report prepared by" — saved per day in daily_reports.
--   daily_report(p_date) collects everything for one day; daily_report_save stores remarks.
-- Run after 0057. Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------- expense report heads
CREATE TABLE IF NOT EXISTS public.expense_report_heads (
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  category_id uuid NOT NULL REFERENCES public.expense_categories(id) ON DELETE CASCADE,
  head text NOT NULL CHECK (head IN ('staff', 'food', 'transport', 'shop', 'other')),
  updated_by uuid REFERENCES public.profiles(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (branch_id, category_id)
);
ALTER TABLE public.expense_report_heads ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public._expense_head_guess(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE
    WHEN lower(coalesce(p_name, '')) ~ '(staff|salar|wage|payroll|bonus|incentive|advance|labou?r|payment)' THEN 'staff'
    WHEN lower(coalesce(p_name, '')) ~ '(tea|coffee|food|snack|lunch|meal|break ?fast|dinner|juice|water can|refresh)' THEN 'food'
    WHEN lower(coalesce(p_name, '')) ~ '(transport|travel|fuel|petrol|diesel|auto|taxi|bus|courier|delivery|freight|parcel|vehicle|bike)' THEN 'transport'
    WHEN lower(coalesce(p_name, '')) ~ '(shop|rent|electric|power|eb |kseb|water|clean|maint|repair|station|internet|phone|mobile|recharge|printing|license|licence|stationery|bank charge|software)' THEN 'shop'
    ELSE 'other' END
$$;

CREATE OR REPLACE FUNCTION public._expense_head_of(p_branch uuid, p_category uuid, p_name text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((SELECT h.head FROM public.expense_report_heads h WHERE h.branch_id = p_branch AND h.category_id = p_category),
                  public._expense_head_guess(p_name))
$$;
REVOKE ALL ON FUNCTION public._expense_head_of(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._dr_admin()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public.my_branch_id();
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF COALESCE(public.my_role(), '') NOT IN ('super_admin', 'admin') THEN RAISE EXCEPTION 'Not authorised: Admin only'; END IF;
  RETURN v_branch;
END $$;
REVOKE ALL ON FUNCTION public._dr_admin() FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION public.expense_heads_list()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._dr_admin();
BEGIN
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'category_id', c.id, 'name', c.name, 'active', c.active, 'shared', c.branch_id IS NULL,
      'head', public._expense_head_of(v_branch, c.id, c.name),
      'set', EXISTS (SELECT 1 FROM public.expense_report_heads h WHERE h.branch_id = v_branch AND h.category_id = c.id))
    ORDER BY c.active DESC, c.name)
    FROM public.expense_categories c WHERE c.branch_id IS NULL OR c.branch_id = v_branch), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.expense_head_set(p_category uuid, p_head text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._dr_admin(); v_name text; v_before text;
BEGIN
  IF p_head NOT IN ('staff', 'food', 'transport', 'shop', 'other') THEN RAISE EXCEPTION 'Choose a report line'; END IF;
  SELECT name INTO v_name FROM public.expense_categories WHERE id = p_category AND (branch_id IS NULL OR branch_id = v_branch);
  IF NOT FOUND THEN RAISE EXCEPTION 'Category not found'; END IF;
  v_before := public._expense_head_of(v_branch, p_category, v_name);
  INSERT INTO public.expense_report_heads (branch_id, category_id, head, updated_by, updated_at)
  VALUES (v_branch, p_category, p_head, auth.uid(), now())
  ON CONFLICT (branch_id, category_id) DO UPDATE SET head = EXCLUDED.head, updated_by = EXCLUDED.updated_by, updated_at = now();
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, before_data, after_data)
  VALUES (v_branch, auth.uid(), 'expense_head_set', 'expense_category', p_category::text,
          jsonb_build_object('name', v_name, 'head', v_before), jsonb_build_object('name', v_name, 'head', p_head));
  RETURN true;
END $$;

-- One category for each line of the report, if the branch has none mapped to it yet.
CREATE OR REPLACE FUNCTION public.expense_standard_categories_add()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._dr_admin(); r record; v_id uuid; n int := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('staff', 'Staff / Other Payments'), ('food', 'Tea / Food'), ('transport', 'Transport'),
                                 ('shop', 'Shop Expenses'), ('other', 'Other Expenses')) v(head, name) LOOP
    IF EXISTS (SELECT 1 FROM public.expense_categories c WHERE (c.branch_id IS NULL OR c.branch_id = v_branch) AND c.active
               AND public._expense_head_of(v_branch, c.id, c.name) = r.head) THEN CONTINUE; END IF;
    SELECT id INTO v_id FROM public.expense_categories WHERE branch_id = v_branch AND lower(trim(name)) = lower(r.name);
    IF v_id IS NULL THEN
      INSERT INTO public.expense_categories (branch_id, name, active, created_by) VALUES (v_branch, r.name, true, auth.uid()) RETURNING id INTO v_id;
      n := n + 1;
    ELSE
      UPDATE public.expense_categories SET active = true WHERE id = v_id;
    END IF;
    INSERT INTO public.expense_report_heads (branch_id, category_id, head, updated_by) VALUES (v_branch, v_id, r.head, auth.uid())
    ON CONFLICT (branch_id, category_id) DO UPDATE SET head = EXCLUDED.head, updated_by = EXCLUDED.updated_by, updated_at = now();
    v_id := NULL;
  END LOOP;
  IF n > 0 THEN
    INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, after_data)
    VALUES (v_branch, auth.uid(), 'expense_category_created', 'expense_category', 'standard', jsonb_build_object('added', n));
  END IF;
  RETURN n;
END $$;

-- ---------------------------------------------------------------- cash deposited / withdrawn
CREATE TABLE IF NOT EXISTS public.cash_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  movement_date date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('bank_deposit', 'owner_withdrawal', 'bank_withdrawal', 'owner_cash_in')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  note text,
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'cancelled')),
  journal_id uuid, reverse_journal_id uuid,
  created_by uuid REFERENCES public.profiles(id), created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid REFERENCES public.profiles(id), cancelled_at timestamptz, cancel_reason text,
  updated_at timestamptz
);
CREATE INDEX IF NOT EXISTS cash_movements_branch_day_idx ON public.cash_movements (branch_id, movement_date);
ALTER TABLE public.cash_movements ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public._cash_mv_label(p_kind text)
RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE p_kind WHEN 'bank_deposit' THEN 'Deposited to bank' WHEN 'owner_withdrawal' THEN 'Taken by owner'
                         WHEN 'bank_withdrawal' THEN 'Cash added from bank' WHEN 'owner_cash_in' THEN 'Cash added by owner' END $$;

CREATE OR REPLACE FUNCTION public.cash_movement_add(p_kind text, p_amount numeric, p_note text DEFAULT NULL, p_date date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_role text := COALESCE(public.my_role(), '');
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_day date := COALESCE(p_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);
  v_id uuid := gen_random_uuid(); v_journal uuid; v_lines jsonb; v_amt numeric := round(COALESCE(p_amount, 0), 2);
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF v_role NOT IN ('super_admin', 'admin', 'pharmacist', 'billing', 'billing_staff') THEN RAISE EXCEPTION 'Not authorised'; END IF;
  IF p_kind NOT IN ('bank_deposit', 'owner_withdrawal', 'bank_withdrawal', 'owner_cash_in') THEN RAISE EXCEPTION 'Choose what happened to the cash'; END IF;
  IF v_amt <= 0 OR v_amt > 10000000 THEN RAISE EXCEPTION 'Enter an amount above zero'; END IF;
  IF v_day > v_today THEN RAISE EXCEPTION 'The date cannot be in the future'; END IF;
  IF v_day < v_today AND v_role NOT IN ('super_admin', 'admin') THEN RAISE EXCEPTION 'Only Admin can record cash for an earlier day'; END IF;
  IF v_day < v_today - 60 THEN RAISE EXCEPTION 'Choose a date within the last 60 days'; END IF;
  v_lines := CASE p_kind
    WHEN 'bank_deposit'    THEN jsonb_build_array(jsonb_build_object('account', 'bank', 'debit', v_amt, 'credit', 0), jsonb_build_object('account', 'cash', 'debit', 0, 'credit', v_amt))
    WHEN 'owner_withdrawal' THEN jsonb_build_array(jsonb_build_object('account', 'opening_balance_equity', 'debit', v_amt, 'credit', 0), jsonb_build_object('account', 'cash', 'debit', 0, 'credit', v_amt))
    WHEN 'bank_withdrawal' THEN jsonb_build_array(jsonb_build_object('account', 'cash', 'debit', v_amt, 'credit', 0), jsonb_build_object('account', 'bank', 'debit', 0, 'credit', v_amt))
    ELSE                        jsonb_build_array(jsonb_build_object('account', 'cash', 'debit', v_amt, 'credit', 0), jsonb_build_object('account', 'opening_balance_equity', 'debit', 0, 'credit', v_amt)) END;
  INSERT INTO public.cash_movements (id, branch_id, movement_date, kind, amount, note, created_by)
  VALUES (v_id, v_branch, v_day, p_kind, v_amt, NULLIF(trim(COALESCE(p_note, '')), ''), auth.uid());
  v_journal := public.post_journal('cash_movement', v_id, public._cash_mv_label(p_kind) || COALESCE(' · ' || NULLIF(trim(p_note), ''), ''), v_lines);
  UPDATE public.cash_movements SET journal_id = v_journal WHERE id = v_id;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, after_data)
  VALUES (v_branch, auth.uid(), 'cash_movement_added', 'cash_movement', v_id::text,
          jsonb_build_object('kind', p_kind, 'amount', v_amt, 'date', v_day, 'note', p_note));
  RETURN jsonb_build_object('id', v_id, 'kind', p_kind, 'label', public._cash_mv_label(p_kind), 'amount', v_amt, 'date', v_day);
END $$;

CREATE OR REPLACE FUNCTION public.cash_movement_cancel(p_id uuid, p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._dr_admin(); m public.cash_movements%rowtype; v_journal uuid; v_lines jsonb;
BEGIN
  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Write a short reason'; END IF;
  SELECT * INTO m FROM public.cash_movements WHERE id = p_id AND branch_id = v_branch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF m.status = 'cancelled' THEN RAISE EXCEPTION 'Already cancelled'; END IF;
  SELECT jsonb_agg(jsonb_build_object('account', l.account, 'debit', l.credit, 'credit', l.debit)) INTO v_lines
  FROM public.financial_ledger l WHERE l.journal_id = m.journal_id;
  IF v_lines IS NOT NULL THEN
    v_journal := public.post_journal('cash_movement', m.id, 'Cancelled: ' || public._cash_mv_label(m.kind) || ' · ' || trim(p_reason), v_lines, m.journal_id);
  END IF;
  UPDATE public.cash_movements SET status = 'cancelled', reverse_journal_id = v_journal, cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = trim(p_reason)
  WHERE id = p_id;
  INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data)
  VALUES (v_branch, auth.uid(), 'cash_movement_cancelled', 'cash_movement', p_id::text, trim(p_reason), jsonb_build_object('kind', m.kind, 'amount', m.amount, 'date', m.movement_date));
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.cash_movements_for_day(p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public.my_branch_id();
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL OR public.my_role() IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'label', public._cash_mv_label(m.kind), 'amount', m.amount,
            'note', m.note, 'status', m.status, 'by', pr.full_name, 'at', m.created_at, 'cancel_reason', m.cancel_reason,
            'out', m.kind IN ('bank_deposit', 'owner_withdrawal')) ORDER BY m.created_at)
    FROM public.cash_movements m LEFT JOIN public.profiles pr ON pr.id = m.created_by
    WHERE m.branch_id = v_branch AND m.movement_date = p_date), '[]'::jsonb);
END $$;

-- cash moved in (+) / out (−) of the drawer on a day
CREATE OR REPLACE FUNCTION public._cash_mv_net(p_branch uuid, p_day date, OUT cash_in numeric, OUT cash_out numeric)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(sum(amount) FILTER (WHERE kind IN ('bank_withdrawal', 'owner_cash_in')), 0),
         COALESCE(sum(amount) FILTER (WHERE kind IN ('bank_deposit', 'owner_withdrawal')), 0)
  FROM public.cash_movements WHERE branch_id = p_branch AND movement_date = p_day AND status = 'posted'
$$;
REVOKE ALL ON FUNCTION public._cash_mv_net(uuid, date) FROM PUBLIC, anon, authenticated;

-- Day Close expected cash: now also counts cash deposited / withdrawn / added
CREATE OR REPLACE FUNCTION public._cash_day_expected(p_branch uuid, p_day date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_open numeric; v_sales numeric := 0; v_rec numeric := 0; v_ref numeric := 0; v_exp numeric := 0; v_sup numeric := 0;
  v_dn numeric := 0; v_cn numeric := 0; v_mi numeric := 0; v_mo numeric := 0;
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
  SELECT cash_in, cash_out INTO v_mi, v_mo FROM public._cash_mv_net(p_branch, p_day);
  RETURN jsonb_build_object('opening', v_open, 'cash_in', round(v_sales + v_rec + v_dn + v_mi, 2), 'cash_out', round(v_ref + v_exp + v_sup + v_cn + v_mo, 2),
    'expected', CASE WHEN v_open IS NULL THEN NULL ELSE round(v_open + v_sales + v_rec + v_dn + v_mi - v_ref - v_exp - v_sup - v_cn - v_mo, 2) END);
END;
$$;

-- Finance cash book: cash deposited / withdrawn / added count in cash in / out and expected closing
CREATE OR REPLACE FUNCTION public.cash_book(p_from date, p_to date)
RETURNS TABLE (day date, opening numeric, opening_by text, opening_at timestamptz, opening_note text,
               cash_sales numeric, cash_receipts numeric, cash_refunds numeric, cash_expenses numeric, cash_supplier numeric,
               cash_in numeric, cash_out numeric, expected_close numeric, next_opening numeric, difference numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._finance_guard();
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'Choose a valid date range'; END IF;
  IF p_to - p_from > 400 THEN RAISE EXCEPTION 'Choose a date range of 400 days or less'; END IF;
  RETURN QUERY
  WITH d AS (SELECT gs::date AS day FROM generate_series(p_from, p_to, interval '1 day') gs),
  sc AS (SELECT (i.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, sum(p.amount) v FROM public.payments p JOIN public.sales_invoices i ON i.id = p.invoice_id
         WHERE i.branch_id = v_branch AND i.status = 'final' AND p.method = 'cash' AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to GROUP BY 1),
  rc AS (SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, sum(amount) v FROM public.customer_receipts
         WHERE branch_id = v_branch AND status = 'posted' AND method = 'cash' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to GROUP BY 1),
  rf AS (SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, sum(total) v FROM public.sales_returns
         WHERE branch_id = v_branch AND refund_method = 'cash' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to GROUP BY 1),
  ex AS (SELECT expense_date AS day, sum(amount) v FROM public.expenses
         WHERE branch_id = v_branch AND status = 'posted' AND payment_method = 'cash' AND expense_date BETWEEN p_from AND p_to GROUP BY 1),
  sp AS (SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, sum(amount) v FROM public.supplier_payments
         WHERE branch_id = v_branch AND status = 'posted' AND method = 'cash' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to GROUP BY 1),
  mv AS (SELECT movement_date AS day,
                sum(amount) FILTER (WHERE kind IN ('bank_withdrawal', 'owner_cash_in')) AS vin,
                sum(amount) FILTER (WHERE kind IN ('bank_deposit', 'owner_withdrawal')) AS vout
         FROM public.cash_movements WHERE branch_id = v_branch AND status = 'posted' AND movement_date BETWEEN p_from AND p_to GROUP BY 1),
  op AS (SELECT o.opening_date AS day, o.amount, pr.full_name, o.created_at, o.note FROM public.daily_cash_openings o LEFT JOIN public.profiles pr ON pr.id = o.created_by
         WHERE o.branch_id = v_branch AND o.opening_date BETWEEN p_from AND p_to + 1)
  SELECT d.day, op.amount, op.full_name, op.created_at, op.note,
         round(COALESCE(sc.v, 0), 2), round(COALESCE(rc.v, 0), 2), round(COALESCE(rf.v, 0), 2), round(COALESCE(ex.v, 0), 2), round(COALESCE(sp.v, 0), 2),
         round(COALESCE(sc.v, 0) + COALESCE(rc.v, 0) + COALESCE(mv.vin, 0), 2),
         round(COALESCE(rf.v, 0) + COALESCE(ex.v, 0) + COALESCE(sp.v, 0) + COALESCE(mv.vout, 0), 2),
         CASE WHEN op.amount IS NULL THEN NULL ELSE round(op.amount + COALESCE(sc.v, 0) + COALESCE(rc.v, 0) + COALESCE(mv.vin, 0) - COALESCE(rf.v, 0) - COALESCE(ex.v, 0) - COALESCE(sp.v, 0) - COALESCE(mv.vout, 0), 2) END,
         nx.amount,
         CASE WHEN op.amount IS NULL OR nx.amount IS NULL THEN NULL
              ELSE round(nx.amount - (op.amount + COALESCE(sc.v, 0) + COALESCE(rc.v, 0) + COALESCE(mv.vin, 0) - COALESCE(rf.v, 0) - COALESCE(ex.v, 0) - COALESCE(sp.v, 0) - COALESCE(mv.vout, 0)), 2) END
  FROM d
  LEFT JOIN op ON op.day = d.day
  LEFT JOIN op nx ON nx.day = d.day + 1
  LEFT JOIN sc ON sc.day = d.day LEFT JOIN rc ON rc.day = d.day LEFT JOIN rf ON rf.day = d.day LEFT JOIN ex ON ex.day = d.day LEFT JOIN sp ON sp.day = d.day
  LEFT JOIN mv ON mv.day = d.day
  ORDER BY d.day DESC;
END;
$$;

-- ---------------------------------------------------------------- remarks / prepared by
CREATE TABLE IF NOT EXISTS public.daily_reports (
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  report_date date NOT NULL,
  remarks text, prepared_by text,
  updated_by uuid REFERENCES public.profiles(id), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (branch_id, report_date)
);
ALTER TABLE public.daily_reports ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.daily_report_save(p_date date, p_remarks text, p_prepared_by text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._dr_admin();
BEGIN
  IF p_date IS NULL THEN RAISE EXCEPTION 'Choose a date'; END IF;
  INSERT INTO public.daily_reports (branch_id, report_date, remarks, prepared_by, updated_by, updated_at)
  VALUES (v_branch, p_date, NULLIF(trim(left(COALESCE(p_remarks, ''), 1000)), ''), NULLIF(trim(left(COALESCE(p_prepared_by, ''), 80)), ''), auth.uid(), now())
  ON CONFLICT (branch_id, report_date) DO UPDATE SET remarks = EXCLUDED.remarks, prepared_by = EXCLUDED.prepared_by, updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN true;
END $$;

-- ---------------------------------------------------------------- everything for one day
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
    'purchases', (SELECT COALESCE(sum(total), 0) FROM public.purchase_invoices
                  WHERE branch_id = v_branch AND COALESCE(status, '') NOT IN ('cancelled', 'draft') AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date),
    'purchase_bills', (SELECT count(*) FROM public.purchase_invoices
                  WHERE branch_id = v_branch AND COALESCE(status, '') NOT IN ('cancelled', 'draft') AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date),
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

-- grants
REVOKE ALL ON FUNCTION public.expense_heads_list(), public.expense_head_set(uuid, text), public.expense_standard_categories_add(),
  public.cash_movement_add(text, numeric, text, date), public.cash_movement_cancel(uuid, text), public.cash_movements_for_day(date),
  public.daily_report_save(date, text, text), public.daily_report(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expense_heads_list(), public.expense_head_set(uuid, text), public.expense_standard_categories_add(),
  public.cash_movement_add(text, numeric, text, date), public.cash_movement_cancel(uuid, text), public.cash_movements_for_day(date),
  public.daily_report_save(date, text, text), public.daily_report(date) TO authenticated;

-- folder copy (0055): keep updated_at current on the new tables
DO $$
DECLARE t text;
BEGIN
  IF to_regproc('public._fc_touch') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['expense_report_heads', 'cash_movements', 'daily_reports'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS fc_touch_updated_at ON public.%I', t);
    EXECUTE format('CREATE TRIGGER fc_touch_updated_at BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public._fc_touch()', t);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
