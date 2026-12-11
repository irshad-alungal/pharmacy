-- 0052 · Medicine-wise sales for a date range ("fast-moving medicines")
-- One row per medicine sold in the period (no 500 limit), with returns, bills, customers, days sold, first / last sale,
-- the amount after item AND bill discounts, estimated cost / profit (admin only) and the stock now.
-- p_include_unsold = true also lists medicines with stock that did not sell in the period (slow / dead stock).
-- Read-only. Safe to run more than once.

CREATE OR REPLACE FUNCTION public.sales_medicine_movement(p_from date, p_to date, p_include_unsold boolean DEFAULT false)
RETURNS TABLE (
  medicine_id uuid, name text, strength text, dosage_form text, brand text, category text, need_doctor_sheet boolean, active boolean,
  qty_sold numeric, qty_returned numeric, net_qty numeric,
  bills integer, customers integer, days_sold integer, first_sold date, last_sold date, last_sold_ever date,
  gross_amount numeric, bill_discount numeric, returns_amount numeric, net_amount numeric,
  est_cost numeric, est_profit numeric,
  stock_sellable numeric, stock_total numeric, reorder_level numeric, next_expiry date, mrp_now numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._sales_guard();
  v_admin boolean := COALESCE(public.my_role(), '') IN ('super_admin','admin');
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF NOT v_admin THEN RAISE EXCEPTION 'Only administrators can see sales and return totals'; END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'Choose a valid date range'; END IF;
  IF p_to - p_from > 3700 THEN RAISE EXCEPTION 'Choose a period of 10 years or less'; END IF;

  RETURN QUERY
  WITH inv AS (                       -- bills of the period, with their line total (to share the bill discount)
    SELECT i.id, i.customer_id, (i.created_at AT TIME ZONE 'Asia/Kolkata')::date AS d, COALESCE(i.discount, 0) AS disc,
           (SELECT sum(x.line_total) FROM public.sales_items x WHERE x.invoice_id = i.id) AS lines
    FROM public.sales_invoices i
    WHERE i.branch_id = v_branch AND i.status = 'final'
      AND i.created_at >= (p_from::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND i.created_at <  ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
  ), sold AS (
    SELECT si.medicine_id,
           sum(COALESCE(si.base_qty, si.qty)) AS q,
           count(DISTINCT si.invoice_id) AS bills,
           count(DISTINCT inv.customer_id) AS custs,
           count(DISTINCT inv.d) AS days,
           min(inv.d) AS first_d, max(inv.d) AS last_d,
           sum(si.line_total) AS gross,
           sum(CASE WHEN inv.lines > 0 THEN inv.disc * si.line_total / inv.lines ELSE 0 END) AS bdisc,
           sum(COALESCE((SELECT sum(a.total_cost) FROM public.inventory_sale_allocations a WHERE a.sales_item_id = si.id), 0)) AS cost
    FROM public.sales_items si JOIN inv ON inv.id = si.invoice_id
    GROUP BY si.medicine_id
  ), ret AS (
    SELECT ri.medicine_id, sum(COALESCE(ri.base_qty, ri.qty)) AS q, sum(ri.line_total) AS amt,
           sum(COALESCE((SELECT sum(a.restored_cost) FROM public.inventory_customer_return_allocations a WHERE a.sales_return_item_id = ri.id), 0)) AS cost
    FROM public.sales_return_items ri JOIN public.sales_returns r ON r.id = ri.return_id
    WHERE r.branch_id = v_branch
      AND r.created_at >= (p_from::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND r.created_at <  ((p_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
    GROUP BY ri.medicine_id
  ), stk AS (
    SELECT b.medicine_id,
           sum(b.qty) FILTER (WHERE b.qty > 0 AND b.expiry > v_today AND NOT COALESCE(b.quarantined, false) AND COALESCE(b.stock_status, 'active') = 'active') AS sellable,
           sum(GREATEST(b.qty, 0)) AS total,
           min(b.expiry) FILTER (WHERE b.qty > 0 AND b.expiry > v_today AND NOT COALESCE(b.quarantined, false) AND COALESCE(b.stock_status, 'active') = 'active') AS next_exp
    FROM public.medicine_batches b WHERE b.branch_id = v_branch GROUP BY b.medicine_id
  )
  SELECT m.id, m.name, m.strength, m.dosage_form, m.brand,
         (SELECT c.name FROM public.categories c WHERE c.id = m.category_id),
         COALESCE(m.need_doctor_sheet, false), COALESCE(m.active, true),
         round(COALESCE(sold.q, 0), 3), round(COALESCE(ret.q, 0), 3), round(COALESCE(sold.q, 0) - COALESCE(ret.q, 0), 3),
         COALESCE(sold.bills, 0)::integer, COALESCE(sold.custs, 0)::integer, COALESCE(sold.days, 0)::integer, sold.first_d, sold.last_d,
         (SELECT max((i2.created_at AT TIME ZONE 'Asia/Kolkata')::date) FROM public.sales_items s2 JOIN public.sales_invoices i2 ON i2.id = s2.invoice_id
           WHERE s2.medicine_id = m.id AND i2.branch_id = v_branch AND i2.status = 'final'),
         round(COALESCE(sold.gross, 0), 2), round(COALESCE(sold.bdisc, 0), 2), round(COALESCE(ret.amt, 0), 2),
         round(COALESCE(sold.gross, 0) - COALESCE(sold.bdisc, 0) - COALESCE(ret.amt, 0), 2),
         round(COALESCE(sold.cost, 0) - COALESCE(ret.cost, 0), 2),
         round(COALESCE(sold.gross, 0) - COALESCE(sold.bdisc, 0) - COALESCE(ret.amt, 0) - (COALESCE(sold.cost, 0) - COALESCE(ret.cost, 0)), 2),
         round(COALESCE(stk.sellable, 0), 3), round(COALESCE(stk.total, 0), 3), COALESCE(m.reorder_level, 0)::numeric, stk.next_exp,
         (SELECT b.mrp FROM public.medicine_batches b WHERE b.medicine_id = m.id AND b.branch_id = v_branch AND b.qty > 0 AND b.expiry > v_today ORDER BY b.expiry LIMIT 1)
  FROM public.medicines m
  LEFT JOIN sold ON sold.medicine_id = m.id
  LEFT JOIN ret ON ret.medicine_id = m.id
  LEFT JOIN stk ON stk.medicine_id = m.id
  WHERE m.branch_id = v_branch
    AND (sold.medicine_id IS NOT NULL OR ret.medicine_id IS NOT NULL
         OR (p_include_unsold AND COALESCE(stk.total, 0) > 0))
  ORDER BY 11 DESC, 21 DESC, m.name;
END;
$$;

REVOKE ALL ON FUNCTION public.sales_medicine_movement(date, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_medicine_movement(date, date, boolean) TO authenticated;

-- speeds up "last sold ever" and the per-medicine lookups
CREATE INDEX IF NOT EXISTS sales_items_medicine_idx ON public.sales_items(medicine_id, invoice_id);

NOTIFY pgrst, 'reload schema';
