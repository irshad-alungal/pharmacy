-- =============================================================================
-- 0064 · Version 100.8 · ORDER section — purchase history, best supplier and what to order
--
--   order_insights(medicine, brief)   everything about ONE medicine for ordering:
--        stock on hand + nearest expiry, what it sells per day (30 / 90 / 365 days), days of stock left,
--        every purchase (supplier, date, batch, packs + free, MRP, rate, discount, GST, net cost per unit, margin),
--        and a summary per supplier (times bought, last / average / best cost, discount, free goods, delivery days, terms).
--        brief = true leaves the long purchase list out (used inside the purchase bill form).
--   order_needed(limit)               medicines that sell but are running low or out, most urgent first.
--
--   Admin / Super Admin / Admin staff only. Purchase costs are shown to Admin / Super Admin only
--   (Admin staff see suppliers, dates, quantities, stock and sales but no money).  Read-only; nothing is changed.
--   Cost per unit = bill line net ÷ (units bought + free units), without GST — the same basis as Reports and Finance.
--   Safe to run more than once. Run after 0063.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.order_insights(p_medicine uuid, p_brief boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_role text := COALESCE(public.my_role(), '');
  v_cost boolean := v_role IN ('super_admin', 'admin');
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_med jsonb; v_stock jsonb; v_sales jsonb; v_hist jsonb := '[]'::jsonb; v_sup jsonb; v_gap numeric;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF v_role NOT IN ('super_admin', 'admin', 'admin_staff') THEN RAISE EXCEPTION 'Not authorised: the Order section is for Admin'; END IF;

  SELECT jsonb_build_object('id', m.id, 'name', m.name, 'strength', m.strength, 'brand', m.brand, 'generic', m.generic_name,
           'form', m.dosage_form, 'mrp', m.mrp, 'tax_rate', m.tax_rate, 'shelf', m.shelf_location, 'reorder_level', m.reorder_level, 'active', m.active)
    INTO v_med FROM public.medicines m WHERE m.id = p_medicine AND m.branch_id = v_branch;
  IF v_med IS NULL THEN RAISE EXCEPTION 'Medicine not found'; END IF;

  SELECT jsonb_build_object(
           'on_hand', COALESCE(sum(b.qty) FILTER (WHERE b.qty > 0 AND NOT COALESCE(b.quarantined, false) AND b.stock_status = 'active' AND b.expiry > v_today), 0),
           'expired', COALESCE(sum(b.qty) FILTER (WHERE b.qty > 0 AND b.expiry <= v_today), 0),
           'nearest_expiry', min(b.expiry) FILTER (WHERE b.qty > 0 AND b.expiry > v_today AND NOT COALESCE(b.quarantined, false) AND b.stock_status = 'active'),
           'batches', COALESCE(jsonb_agg(jsonb_build_object('batch_no', b.batch_no, 'expiry', b.expiry, 'qty', b.qty) ORDER BY b.expiry) FILTER (WHERE b.qty > 0), '[]'::jsonb))
    INTO v_stock
    FROM public.medicine_batches b WHERE b.medicine_id = p_medicine AND b.branch_id = v_branch;

  SELECT jsonb_build_object(
           'qty_30', COALESCE(sum(s.qty) FILTER (WHERE s.d >= v_today - 29), 0),
           'qty_90', COALESCE(sum(s.qty) FILTER (WHERE s.d >= v_today - 89), 0),
           'qty_365', COALESCE(sum(s.qty), 0),
           'bills_30', count(DISTINCT s.invoice_id) FILTER (WHERE s.d >= v_today - 29),
           'last_sold', max(s.d),
           'months', COALESCE((SELECT jsonb_agg(jsonb_build_object('month', t.mo, 'qty', t.q) ORDER BY t.mo)
                               FROM (SELECT to_char(date_trunc('month', s2.d), 'YYYY-MM') AS mo, sum(s2.qty) AS q
                                     FROM (SELECT (i2.created_at AT TIME ZONE 'Asia/Kolkata')::date AS d, si2.qty
                                           FROM public.sales_items si2 JOIN public.sales_invoices i2 ON i2.id = si2.invoice_id
                                           WHERE si2.medicine_id = p_medicine AND i2.branch_id = v_branch AND i2.status = 'final'
                                             AND (i2.created_at AT TIME ZONE 'Asia/Kolkata')::date >= v_today - 182) s2 GROUP BY 1) t), '[]'::jsonb))
    INTO v_sales
    FROM (SELECT si.qty, si.invoice_id, (i.created_at AT TIME ZONE 'Asia/Kolkata')::date AS d
          FROM public.sales_items si JOIN public.sales_invoices i ON i.id = si.invoice_id
          WHERE si.medicine_id = p_medicine AND i.branch_id = v_branch AND i.status = 'final'
            AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date >= v_today - 364) s;

  -- every purchase of this medicine, cancelled bills left out
  WITH pp AS (
    SELECT pv.id AS invoice_id, pv.purchase_no, pv.supplier_invoice_no AS invoice_no, pv.invoice_date, pv.created_at, pv.payment_terms, pv.order_date,
           pv.distributor_id, d.name AS supplier, d.phone, b.batch_no, b.expiry,
           pi.qty, COALESCE(pi.free_qty, 0) AS free_qty, pi.unit_factor AS pack, pi.base_qty, COALESCE(pi.free_base_qty, 0) AS free_base,
           pi.mrp, pi.unit_price, pi.tax_rate, pi.line_discount, pi.line_net,
           CASE WHEN pi.base_qty + COALESCE(pi.free_base_qty, 0) > 0 THEN pi.line_net / (pi.base_qty + COALESCE(pi.free_base_qty, 0)) END AS cost_unit
    FROM public.purchase_items pi
    JOIN public.purchase_invoices pv ON pv.id = pi.invoice_id
    LEFT JOIN public.distributors d ON d.id = pv.distributor_id
    LEFT JOIN public.medicine_batches b ON b.id = pi.batch_id
    WHERE pi.medicine_id = p_medicine AND pi.branch_id = v_branch AND COALESCE(pv.status, '') <> 'cancelled'
  ), hist AS (
    SELECT jsonb_agg(jsonb_build_object(
             'invoice_id', x.invoice_id, 'purchase_no', x.purchase_no, 'invoice_no', x.invoice_no, 'date', x.invoice_date, 'supplier', x.supplier,
             'distributor_id', x.distributor_id, 'batch_no', x.batch_no, 'expiry', x.expiry, 'packs', x.qty, 'free_packs', x.free_qty, 'pack', x.pack,
             'units', x.base_qty, 'free_units', x.free_base, 'mrp_pack', x.mrp, 'tax_rate', x.tax_rate,
             'rate_pack', CASE WHEN v_cost THEN x.unit_price END,
             'discount', CASE WHEN v_cost THEN x.line_discount END,
             'cost_unit', CASE WHEN v_cost THEN round(x.cost_unit, 4) END,
             'cost_pack', CASE WHEN v_cost THEN round(x.cost_unit * x.pack, 2) END,
             'margin_pct', CASE WHEN v_cost AND x.mrp > 0 AND x.pack > 0 AND x.cost_unit IS NOT NULL
                                THEN round((1 - x.cost_unit / ((x.mrp / x.pack) / (1 + COALESCE(x.tax_rate, 0) / 100))) * 100, 1) END
           ) ORDER BY x.created_at DESC) AS j
    FROM (SELECT * FROM pp ORDER BY created_at DESC LIMIT 150) x
  ), sup AS (
    SELECT jsonb_agg(to_jsonb(t) ORDER BY t.last_cost_unit NULLS LAST, t.last_date DESC) AS j
    FROM (
      SELECT p.distributor_id, p.supplier AS name, p.phone,
             count(DISTINCT p.invoice_id) AS orders, sum(p.base_qty) AS units, sum(p.free_base) AS free_units,
             max(p.invoice_date) AS last_date,
             round(sum(p.free_base)::numeric / NULLIF(sum(p.base_qty), 0) * 100, 1) AS free_pct,
             round(avg(p.invoice_date - p.order_date) FILTER (WHERE p.order_date IS NOT NULL), 1) AS lead_days,
             (array_agg(p.payment_terms ORDER BY p.created_at DESC))[1] AS last_terms,
             (array_agg(p.pack ORDER BY p.created_at DESC))[1] AS last_pack,
             CASE WHEN v_cost THEN round((array_agg(p.cost_unit ORDER BY p.created_at DESC))[1], 4) END AS last_cost_unit,
             CASE WHEN v_cost THEN round(sum(p.line_net) / NULLIF(sum(p.base_qty + p.free_base), 0), 4) END AS avg_cost_unit,
             CASE WHEN v_cost THEN round(min(p.cost_unit), 4) END AS best_cost_unit,
             CASE WHEN v_cost THEN round(sum(p.line_discount) / NULLIF(sum(p.qty * p.unit_price), 0) * 100, 2) END AS avg_disc_pct
      FROM pp p GROUP BY p.distributor_id, p.supplier, p.phone
    ) t
  ), gap AS (
    SELECT round(avg(g.d), 1) AS days FROM (SELECT (invoice_date - lag(invoice_date) OVER (ORDER BY invoice_date))::numeric AS d FROM (SELECT DISTINCT invoice_date FROM pp) z) g WHERE g.d IS NOT NULL
  )
  SELECT CASE WHEN p_brief THEN '[]'::jsonb ELSE COALESCE((SELECT j FROM hist), '[]'::jsonb) END,
         COALESCE((SELECT j FROM sup), '[]'::jsonb), (SELECT days FROM gap)
    INTO v_hist, v_sup, v_gap;

  RETURN jsonb_build_object('costs', v_cost, 'today', v_today, 'medicine', v_med, 'stock', v_stock, 'sales', v_sales,
                            'suppliers', v_sup, 'history', v_hist, 'order_every_days', v_gap);
END $$;
REVOKE ALL ON FUNCTION public.order_insights(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_insights(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.order_needed(p_limit integer DEFAULT 60)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_role text := COALESCE(public.my_role(), '');
  v_cost boolean := v_role IN ('super_admin', 'admin');
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  IF v_role NOT IN ('super_admin', 'admin', 'admin_staff') THEN RAISE EXCEPTION 'Not authorised: the Order section is for Admin'; END IF;
  WITH stock AS (
    SELECT b.medicine_id, COALESCE(sum(b.qty) FILTER (WHERE b.qty > 0 AND NOT COALESCE(b.quarantined, false) AND b.stock_status = 'active' AND b.expiry > v_today), 0) AS on_hand
    FROM public.medicine_batches b WHERE b.branch_id = v_branch GROUP BY b.medicine_id
  ), sold AS (
    SELECT si.medicine_id, sum(si.qty) FILTER (WHERE (i.created_at AT TIME ZONE 'Asia/Kolkata')::date >= v_today - 29) AS q30, sum(si.qty) AS q90
    FROM public.sales_items si JOIN public.sales_invoices i ON i.id = si.invoice_id
    WHERE i.branch_id = v_branch AND i.status = 'final' AND (i.created_at AT TIME ZONE 'Asia/Kolkata')::date >= v_today - 89
    GROUP BY si.medicine_id
  ), lastp AS (
    SELECT DISTINCT ON (pi.medicine_id) pi.medicine_id, pv.invoice_date, d.name AS supplier,
           CASE WHEN pi.base_qty + COALESCE(pi.free_base_qty, 0) > 0 THEN pi.line_net / (pi.base_qty + COALESCE(pi.free_base_qty, 0)) END AS cost_unit
    FROM public.purchase_items pi JOIN public.purchase_invoices pv ON pv.id = pi.invoice_id LEFT JOIN public.distributors d ON d.id = pv.distributor_id
    WHERE pi.branch_id = v_branch AND COALESCE(pv.status, '') <> 'cancelled'
    ORDER BY pi.medicine_id, pv.created_at DESC
  ), rows AS (
    SELECT m.id, m.name, m.strength, COALESCE(s.on_hand, 0) AS on_hand, m.reorder_level,
           COALESCE(o.q30, 0) AS q30, COALESCE(o.q90, 0) AS q90,
           GREATEST(COALESCE(o.q30, 0) / 30.0, COALESCE(o.q90, 0) / 90.0) AS per_day,
           lp.supplier, lp.invoice_date AS last_date, lp.cost_unit
    FROM public.medicines m
    LEFT JOIN stock s ON s.medicine_id = m.id LEFT JOIN sold o ON o.medicine_id = m.id LEFT JOIN lastp lp ON lp.medicine_id = m.id
    WHERE m.branch_id = v_branch AND m.active = true AND COALESCE(o.q90, 0) > 0
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', r.id, 'name', r.name, 'strength', r.strength, 'on_hand', r.on_hand, 'reorder_level', r.reorder_level,
           'sold_30', r.q30, 'sold_90', r.q90, 'per_day', round(r.per_day, 2),
           'days_left', CASE WHEN r.per_day > 0 THEN round(r.on_hand / r.per_day, 1) END,
           'state', CASE WHEN r.on_hand <= 0 THEN 'out' ELSE 'low' END,
           'last_supplier', r.supplier, 'last_date', r.last_date,
           'last_cost_unit', CASE WHEN v_cost THEN round(r.cost_unit, 4) END)
         ORDER BY (r.on_hand <= 0) DESC, r.on_hand / NULLIF(r.per_day, 0) NULLS FIRST, r.q30 DESC), '[]'::jsonb)
    INTO v
    FROM (SELECT * FROM rows WHERE on_hand <= GREATEST(COALESCE(reorder_level, 0), 0) OR on_hand / NULLIF(per_day, 0) < 14
          ORDER BY (on_hand <= 0) DESC, on_hand / NULLIF(per_day, 0) NULLS FIRST, q30 DESC LIMIT GREATEST(LEAST(COALESCE(p_limit, 60), 300), 1)) r;
  RETURN jsonb_build_object('costs', v_cost, 'rows', v);
END $$;
REVOKE ALL ON FUNCTION public.order_needed(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.order_needed(integer) TO authenticated;
NOTIFY pgrst, 'reload schema';
