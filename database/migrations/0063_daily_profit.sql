-- =============================================================================
-- 0063 · Version 100.8 · Daily report: PROFIT and PROFIT MARGIN (before expenses)
--
--   daily_profit(date) → for the bills of that day (India date, cancelled bills left out):
--       sales_ex   sales without GST (after bill discount, as Reports)
--       cost       cost of the medicines sold (FIFO purchase cost, as Reports / Finance)
--       profit     sales_ex − cost            (expenses are NOT taken off)
--       margin_pct profit ÷ sales_ex × 100
--   Only Admin / Super Admin see it (it shows purchase cost); anyone else gets visible = false.
--   Read-only. Safe to run more than once. Run after 0062.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.daily_profit(p_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF p_date IS NULL THEN RAISE EXCEPTION 'Choose a date'; END IF;
  IF COALESCE(public.my_role(), '') NOT IN ('super_admin', 'admin') THEN
    RETURN jsonb_build_object('visible', false, 'date', p_date);
  END IF;
  WITH lines AS (
    SELECT si.invoice_id,
           public._sale_line_taxable(si) AS taxable,
           (SELECT sum(a.total_cost) FROM public.inventory_sale_allocations a WHERE a.sales_item_id = si.id) AS cogs
    FROM public.sales_items si JOIN public.sales_invoices i ON i.id = si.invoice_id
    WHERE i.branch_id = v_branch AND i.status = 'final' AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date
  ), per AS (
    SELECT i.id,
           COALESCE(sum(l.taxable), 0) * CASE WHEN i.subtotal > 0 THEN i.total / i.subtotal ELSE 1 END AS sales_ex,
           COALESCE(sum(l.cogs), 0) AS cost,
           count(l.*) FILTER (WHERE l.cogs IS NULL) AS unknown_lines
    FROM public.sales_invoices i LEFT JOIN lines l ON l.invoice_id = i.id
    WHERE i.branch_id = v_branch AND i.status = 'final' AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date = p_date
    GROUP BY i.id, i.total, i.subtotal
  )
  SELECT jsonb_build_object(
           'visible', true, 'date', p_date, 'bills', count(*),
           'sales_ex', round(COALESCE(sum(sales_ex), 0), 2), 'cost', round(COALESCE(sum(cost), 0), 2),
           'profit', round(COALESCE(sum(sales_ex), 0) - COALESCE(sum(cost), 0), 2),
           'margin_pct', CASE WHEN COALESCE(sum(sales_ex), 0) > 0 THEN round((sum(sales_ex) - sum(cost)) / sum(sales_ex) * 100, 2) END,
           'unknown_lines', COALESCE(sum(unknown_lines), 0))
  INTO v FROM per;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.daily_profit(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.daily_profit(date) TO authenticated;
NOTIFY pgrst, 'reload schema';
