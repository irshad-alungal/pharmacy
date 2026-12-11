-- =============================================================================
-- 0056 · Version 99.7 · Profit panel in Billing (Admin / Super Admin only)
--   billing_batch_costs(p_batches): purchase cost per unit of each batch in the bill,
--   including GST — from the latest (not cancelled) purchase line of that batch, otherwise
--   from initial (opening) stock. Same figures as the "Purchase details" (eye) view.
--   Staff get nothing back ({ admin: false }), so cost and profit stay hidden from them.
-- Run after 0055. Safe to run more than once.
-- =============================================================================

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
  SELECT COALESCE(jsonb_object_agg(b.id, jsonb_build_object('cost', c.cost, 'gst', c.gst, 'source', c.source, 'bill', c.bill)), '{}'::jsonb)
  INTO v_out
  FROM public.medicine_batches b
  LEFT JOIN LATERAL (
    SELECT * FROM (
      SELECT round(pi.line_net * (1 + COALESCE(pi.tax_rate, 0) / 100) / NULLIF(pi.base_qty + COALESCE(pi.free_base_qty, 0), 0), 4) AS cost,
             pi.tax_rate AS gst, 'purchase'::text AS source, COALESCE(pv.supplier_invoice_no, pv.purchase_no::text) AS bill, pv.created_at AS at, 1 AS pri
      FROM public.purchase_items pi JOIN public.purchase_invoices pv ON pv.id = pi.invoice_id
      WHERE pi.batch_id = b.id AND pi.branch_id = v_branch AND COALESCE(pv.status, '') <> 'cancelled'
      UNION ALL
      SELECT round(i.prate / NULLIF(i.pack_size, 0) * (1 + COALESCE(i.tax_rate, 0) / 100), 4),
             i.tax_rate, 'opening', 'Initial stock', COALESCE(s.submitted_at, i.created_at), 2
      FROM public.opening_stock_items i JOIN public.opening_stock_sessions s ON s.id = i.session_id
      WHERE i.batch_id = b.id AND i.branch_id = v_branch AND s.status = 'submitted'
    ) z WHERE z.cost IS NOT NULL ORDER BY z.pri, z.at DESC LIMIT 1
  ) c ON true
  WHERE b.id = ANY (p_batches) AND b.branch_id = v_branch;
  RETURN jsonb_build_object('admin', true, 'costs', v_out);
END $$;
REVOKE ALL ON FUNCTION public.billing_batch_costs(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_batch_costs(uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
