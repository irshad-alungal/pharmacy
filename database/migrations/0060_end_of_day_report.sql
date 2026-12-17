-- =============================================================================
-- 0060 · Version 99.15 · End Of Day Report (Reports → End Of Day Report)
--   eod_report(from, to, cashier, payment mode, detail, items) gives, for a date range (India dates):
--     • days     — one row per day: bills, gross sale, discount, net, cash / UPI / card / credit,
--                  GST, net without GST, cost and margin (cost and margin: Admin only)
--     • bills    — one row per final bill (detail / invoice report); with items when p_items = true
--     • returns  — sales returns made in the range (POS Sale Return report)
--     • credit_received — customer dues received in the range
--     • cashiers — people who billed in the range (for the Cashier filter)
--   Gross sale = bill total + discounts (item + bill discount). Net = bill total (what the customer paid).
--   Cost = FIFO cost of the units sold (same as Reports and the All Bills PDF). Cancelled bills are left out.
--   Read-only: no table is changed. Run after 0059. Safe to run more than once.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.eod_report(
  p_from date, p_to date, p_cashier uuid DEFAULT NULL, p_mode text DEFAULT NULL,
  p_detail boolean DEFAULT true, p_items boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_admin boolean := COALESCE(public.my_role(), '') IN ('super_admin', 'admin');
  v_bills jsonb; v_days jsonb; v_returns jsonb; v_cashiers jsonb; v_credit numeric := 0; v_cancelled integer := 0;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'Choose a valid date range'; END IF;
  IF p_to - p_from > 400 THEN RAISE EXCEPTION 'Choose a date range of 400 days or less'; END IF;
  IF p_items AND p_to - p_from > 31 THEN RAISE EXCEPTION 'The invoice report is limited to 31 days'; END IF;
  IF p_mode IS NOT NULL AND p_mode NOT IN ('cash', 'upi', 'card', 'credit') THEN RAISE EXCEPTION 'Unknown payment mode'; END IF;

  SELECT COALESCE(jsonb_agg(j ORDER BY (j->>'at')), '[]'::jsonb) INTO v_bills FROM (
    SELECT jsonb_build_object(
      'id', i.id, 'invoice_no', i.invoice_no, 'at', i.created_at,
      'day', (i.created_at AT TIME ZONE 'Asia/Kolkata')::date,
      'cashier', COALESCE(pr.full_name, ''), 'customer', c.name,
      'gross', round(COALESCE(i.total, 0) + COALESCE(i.discount, 0) + COALESCE(i.line_discount, 0), 2),
      'disc', round(COALESCE(i.discount, 0) + COALESCE(i.line_discount, 0), 2),
      'net', round(COALESCE(i.total, 0), 2),
      'cash', round(COALESCE(pm.cash, 0), 2), 'upi', round(COALESCE(pm.upi, 0), 2),
      'card', round(COALESCE(pm.card, 0), 2), 'credit', round(COALESCE(pm.credit, 0), 2),
      'sales_ex', round(x.sales_ex, 2), 'gst', round(COALESCE(i.total, 0) - x.sales_ex, 2),
      'cost', CASE WHEN v_admin THEN round(x.cost, 2) END,
      'returned', round(COALESCE(rt.total, 0), 2),
      'items', CASE WHEN p_items THEN (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
                 'name', trim(m.name || ' ' || COALESCE(m.strength, '')), 'batch', b.batch_no, 'qty', si.qty,
                 'rate', si.unit_price, 'gst', si.tax_rate, 'amount', si.line_total) ORDER BY si.id), '[]'::jsonb)
        FROM public.sales_items si JOIN public.medicines m ON m.id = si.medicine_id
        LEFT JOIN public.medicine_batches b ON b.id = si.batch_id WHERE si.invoice_id = i.id) END
    ) AS j
    FROM public.sales_invoices i
    LEFT JOIN public.customers c ON c.id = i.customer_id
    LEFT JOIN public.profiles pr ON pr.id = i.created_by
    LEFT JOIN LATERAL (
      SELECT sum(p.amount) FILTER (WHERE p.method = 'cash') AS cash, sum(p.amount) FILTER (WHERE p.method = 'upi') AS upi,
             sum(p.amount) FILTER (WHERE p.method = 'card') AS card, sum(p.amount) FILTER (WHERE p.method = 'credit') AS credit
      FROM public.payments p WHERE p.invoice_id = i.id) pm ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(public._sale_line_taxable(si)), 0) * CASE WHEN i.subtotal > 0 THEN i.total / i.subtotal ELSE 1 END AS sales_ex,
             COALESCE(sum((SELECT sum(a.total_cost) FROM public.inventory_sale_allocations a WHERE a.sales_item_id = si.id)), 0) AS cost
      FROM public.sales_items si WHERE si.invoice_id = i.id) x ON true
    LEFT JOIN LATERAL (SELECT sum(r.total) AS total FROM public.sales_returns r WHERE r.invoice_id = i.id) rt ON true
    WHERE i.branch_id = v_branch AND i.status = 'final'
      AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to
      AND (p_cashier IS NULL OR i.created_by = p_cashier)
      AND (p_mode IS NULL OR EXISTS (SELECT 1 FROM public.payments q WHERE q.invoice_id = i.id AND q.method = p_mode))
  ) t;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'day', d.day, 'bills', d.bills, 'gross', d.gross, 'disc', d.disc, 'net', d.net,
           'cash', d.cash, 'upi', d.upi, 'card', d.card, 'credit', d.credit,
           'sales_ex', d.sales_ex, 'gst', d.gst, 'cost', d.cost,
           'margin', CASE WHEN v_admin THEN round(d.sales_ex - d.cost, 2) END) ORDER BY d.day), '[]'::jsonb)
  INTO v_days FROM (
    SELECT b.day, count(*) AS bills, round(sum(b.gross), 2) AS gross, round(sum(b.disc), 2) AS disc, round(sum(b.net), 2) AS net,
           round(sum(b.cash), 2) AS cash, round(sum(b.upi), 2) AS upi, round(sum(b.card), 2) AS card, round(sum(b.credit), 2) AS credit,
           round(sum(b.sales_ex), 2) AS sales_ex, round(sum(b.gst), 2) AS gst, round(sum(b.cost), 2) AS cost
    FROM jsonb_to_recordset(v_bills) AS b(day date, gross numeric, disc numeric, net numeric, cash numeric, upi numeric,
                                          card numeric, credit numeric, sales_ex numeric, gst numeric, cost numeric)
    GROUP BY b.day) d;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'return_no', r.return_no, 'at', r.created_at, 'day', (r.created_at AT TIME ZONE 'Asia/Kolkata')::date,
           'invoice_no', i.invoice_no, 'customer', c.name, 'total', round(r.total, 2),
           'method', r.refund_method, 'reason', r.reason) ORDER BY r.created_at), '[]'::jsonb)
  INTO v_returns
  FROM public.sales_returns r LEFT JOIN public.sales_invoices i ON i.id = r.invoice_id LEFT JOIN public.customers c ON c.id = i.customer_id
  WHERE r.branch_id = v_branch AND (r.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name) ORDER BY u.name), '[]'::jsonb)
  INTO v_cashiers FROM (
    SELECT DISTINCT pr.id, COALESCE(pr.full_name, 'Unknown') AS name
    FROM public.sales_invoices i JOIN public.profiles pr ON pr.id = i.created_by
    WHERE i.branch_id = v_branch AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to) u;

  SELECT count(*) INTO v_cancelled FROM public.sales_invoices i
  WHERE i.branch_id = v_branch AND i.status <> 'final' AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_from AND p_to;

  IF to_regclass('public.customer_receipts') IS NOT NULL THEN
    EXECUTE $q$SELECT COALESCE(sum(amount), 0) FROM public.customer_receipts
                WHERE branch_id = $1 AND status = 'posted' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2 AND $3$q$
      INTO v_credit USING v_branch, p_from, p_to;
  END IF;

  RETURN jsonb_build_object(
    'from', p_from, 'to', p_to, 'admin', v_admin, 'generated_at', now(),
    'days', v_days, 'bills', CASE WHEN p_detail THEN v_bills ELSE '[]'::jsonb END,
    'returns', v_returns, 'cashiers', v_cashiers, 'credit_received', round(v_credit, 2), 'cancelled', v_cancelled);
END $$;
REVOKE ALL ON FUNCTION public.eod_report(date, date, uuid, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.eod_report(date, date, uuid, text, boolean, boolean) TO authenticated;
NOTIFY pgrst, 'reload schema';
