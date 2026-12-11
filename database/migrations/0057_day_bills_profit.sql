-- =============================================================================
-- 0057 · Version 99.8 · Profit in the "All Bills for the Day" A4 PDF (Admin / Super Admin only)
--   Profit is worked out the same way as Reports and Finance (P&L):
--     profit = sales without GST (after item and bill discounts) − FIFO cost of the units sold
--   • day_bills_profit(p_date): per bill of that day — sales ex-GST, cost (FIFO, recorded at the
--     sale in inventory_sale_allocations), profit and margin (profit ÷ sales ex-GST).
--     Profit is as billed: returns made later are not deducted (Reports show them separately).
--   • billing_batch_costs (Billing profit panel, 0056) now gives the batch's FIFO cost per unit
--     without GST (from its remaining cost layers), so the panel, this PDF and Reports agree.
-- Run after 0056. Safe to run more than once.
-- =============================================================================

DROP FUNCTION IF EXISTS public._batch_unit_cost(uuid, uuid);

CREATE OR REPLACE FUNCTION public.billing_batch_costs(p_batches uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._billing_assert_staff();
  v_admin boolean := COALESCE(public.my_role(), '') IN ('super_admin', 'admin');
  v_out jsonb;
BEGIN
  IF NOT v_admin THEN RETURN jsonb_build_object('admin', false, 'costs', '{}'::jsonb); END IF;
  SELECT COALESCE(jsonb_object_agg(b.id, jsonb_build_object('cost', c.cost, 'basis', 'ex_gst', 'source', c.source)), '{}'::jsonb)
  INTO v_out
  FROM public.medicine_batches b
  LEFT JOIN LATERAL (
    SELECT * FROM (
      -- what the next units will cost (FIFO layers still in stock; free goods count at 0)
      SELECT round(sum(l.remaining_qty * COALESCE(l.unit_cost, 0)) / NULLIF(sum(l.remaining_qty), 0), 4) AS cost, 'fifo'::text AS source, 1 AS pri
      FROM public.inventory_cost_layers l WHERE l.batch_id = b.id AND l.branch_id = v_branch AND l.remaining_qty > 0
      UNION ALL
      SELECT * FROM (SELECT round(l.unit_cost, 4), 'fifo_last', 2 FROM public.inventory_cost_layers l
                     WHERE l.batch_id = b.id AND l.branch_id = v_branch AND l.layer_type <> 'free' ORDER BY l.received_at DESC LIMIT 1) x
      UNION ALL
      SELECT * FROM (SELECT round(pi.line_net / NULLIF(pi.base_qty + COALESCE(pi.free_base_qty, 0), 0), 4), 'purchase', 3
                     FROM public.purchase_items pi JOIN public.purchase_invoices pv ON pv.id = pi.invoice_id
                     WHERE pi.batch_id = b.id AND pi.branch_id = v_branch AND COALESCE(pv.status, '') <> 'cancelled'
                     ORDER BY pv.created_at DESC LIMIT 1) y
    ) z WHERE z.cost IS NOT NULL ORDER BY z.pri LIMIT 1
  ) c ON true
  WHERE b.id = ANY (p_batches) AND b.branch_id = v_branch;
  RETURN jsonb_build_object('admin', true, 'basis', 'ex_gst', 'costs', v_out);
END $$;
REVOKE ALL ON FUNCTION public.billing_batch_costs(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_batch_costs(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.day_bills_profit(p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_out jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF COALESCE(public.my_role(), '') NOT IN ('super_admin', 'admin') THEN RAISE EXCEPTION 'Not authorised: profit is for Admin only'; END IF;
  WITH lines AS (
    SELECT si.invoice_id,
           public._sale_line_taxable(si) AS taxable,
           (SELECT sum(a.total_cost) FROM public.inventory_sale_allocations a WHERE a.sales_item_id = si.id) AS cogs
    FROM public.sales_items si JOIN public.sales_invoices i ON i.id = si.invoice_id
    WHERE i.branch_id = v_branch AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date
  ), per AS (
    SELECT i.id,
           COALESCE(sum(l.taxable), 0) * CASE WHEN i.subtotal > 0 THEN i.total / i.subtotal ELSE 1 END AS sales_ex,   -- after bill discount, as Reports
           COALESCE(sum(l.cogs), 0) AS cost,
           count(l.*) FILTER (WHERE l.cogs IS NULL) AS unknown_lines,
           count(l.*) AS lines
    FROM public.sales_invoices i LEFT JOIN lines l ON l.invoice_id = i.id
    WHERE i.branch_id = v_branch AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date
    GROUP BY i.id, i.total, i.subtotal
  )
  SELECT COALESCE(jsonb_object_agg(id, jsonb_build_object(
           'sales_ex', round(sales_ex, 2), 'cost', round(cost, 2), 'profit', round(sales_ex - cost, 2),
           'margin', CASE WHEN sales_ex > 0 THEN round((sales_ex - cost) / sales_ex * 100, 2) END,
           'unknown_lines', unknown_lines, 'lines', lines)), '{}'::jsonb)
  INTO v_out FROM per;
  RETURN jsonb_build_object('date', p_date, 'basis', 'ex_gst', 'bills', v_out);
END $$;
REVOKE ALL ON FUNCTION public.day_bills_profit(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.day_bills_profit(date) TO authenticated;

NOTIFY pgrst, 'reload schema';
