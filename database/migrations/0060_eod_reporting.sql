-- =============================================================================
-- 0060 · End Of Day Reporting (v100.3)
-- Adds optional transaction metadata used by the EOD filters and a secured,
-- branch-scoped bill-level dataset for Summary, Detail and Invoice reports.
-- Existing sales are preserved; new metadata columns default to NULL / 0.
-- Run once in Supabase SQL Editor after migration 0059. Safe to run repeatedly.
-- =============================================================================

ALTER TABLE public.sales_invoices
  ADD COLUMN IF NOT EXISTS member_id text,
  ADD COLUMN IF NOT EXISTS rx_no text,
  ADD COLUMN IF NOT EXISTS insurance_company text,
  ADD COLUMN IF NOT EXISTS insurance_plan text,
  ADD COLUMN IF NOT EXISTS insurance_amount numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credit_company text;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS card_type text,
  ADD COLUMN IF NOT EXISTS card_last4 text;

-- Do not store full card numbers. Keep only a validated last-four value if supplied.
UPDATE public.payments
SET card_last4 = right(regexp_replace(card_last4, '[^0-9]', '', 'g'), 4)
WHERE card_last4 IS NOT NULL
  AND card_last4 <> right(regexp_replace(card_last4, '[^0-9]', '', 'g'), 4);

CREATE INDEX IF NOT EXISTS sales_invoices_branch_created_eod_idx
  ON public.sales_invoices (branch_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.eod_report_rows(
  p_from timestamptz,
  p_to timestamptz
)
RETURNS TABLE (
  invoice_id uuid,
  invoice_no text,
  member_id text,
  rx_no text,
  created_at timestamptz,
  sale_date date,
  cashier text,
  customer text,
  status text,
  items integer,
  qty numeric,
  medicines text,
  gross_sale numeric,
  discount numeric,
  net_sale numeric,
  cash numeric,
  card numeric,
  upi numeric,
  credit numeric,
  card_type text,
  card_last4 text,
  insurance_company text,
  insurance_plan text,
  insurance numeric,
  credit_company text,
  cost numeric,
  cost_complete boolean,
  margin numeric,
  margin_pct numeric,
  sale_vat numeric,
  net_vat numeric,
  returned numeric,
  credit_received numeric
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_role text := COALESCE(public.my_role(), '');
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN
    RAISE EXCEPTION 'Login and active branch required';
  END IF;
  IF v_role NOT IN ('super_admin', 'admin') THEN
    RAISE EXCEPTION 'Only Admin and Super Admin can generate End Of Day reports';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'Choose a valid From and To date/time';
  END IF;
  IF p_to - p_from > interval '400 days' THEN
    RAISE EXCEPTION 'Choose a date/time range of 400 days or less';
  END IF;

  RETURN QUERY
  WITH inv AS (
    SELECT i.*
    FROM public.sales_invoices i
    WHERE i.branch_id = v_branch
      AND i.created_at >= p_from
      AND i.created_at <= p_to
  ),
  pay AS (
    SELECT p.invoice_id,
      round(COALESCE(sum(p.amount) FILTER (WHERE p.method = 'cash'), 0), 2) AS cash,
      round(COALESCE(sum(p.amount) FILTER (WHERE p.method = 'card'), 0), 2) AS card,
      round(COALESCE(sum(p.amount) FILTER (WHERE p.method = 'upi'), 0), 2) AS upi,
      round(COALESCE(sum(p.amount) FILTER (WHERE p.method = 'credit'), 0), 2) AS credit,
      string_agg(DISTINCT nullif(trim(p.card_type), ''), ', ' ORDER BY nullif(trim(p.card_type), ''))
        FILTER (WHERE p.method = 'card' AND nullif(trim(p.card_type), '') IS NOT NULL) AS card_type,
      string_agg(DISTINCT '•••• ' || right(regexp_replace(COALESCE(p.card_last4, ''), '[^0-9]', '', 'g'), 4), ', ')
        FILTER (WHERE p.method = 'card' AND length(regexp_replace(COALESCE(p.card_last4, ''), '[^0-9]', '', 'g')) >= 4) AS card_last4
    FROM public.payments p
    JOIN inv i ON i.id = p.invoice_id
    WHERE p.branch_id = v_branch
    GROUP BY p.invoice_id
  ),
  item_cost AS (
    SELECT si.id,
      (SELECT sum(a.total_cost) FROM public.inventory_sale_allocations a WHERE a.sales_item_id = si.id) AS cost
    FROM public.sales_items si
    JOIN inv i ON i.id = si.invoice_id
    WHERE si.branch_id = v_branch
  ),
  item AS (
    SELECT si.invoice_id,
      count(*)::integer AS items,
      round(COALESCE(sum(si.qty), 0), 3) AS qty,
      string_agg(DISTINCT trim(m.name || ' ' || COALESCE(m.strength, '')), ', ' ORDER BY trim(m.name || ' ' || COALESCE(m.strength, ''))) AS medicines,
      round(COALESCE(sum(ic.cost), 0), 2) AS cost,
      bool_and(ic.cost IS NOT NULL) AS cost_complete
    FROM public.sales_items si
    JOIN inv i ON i.id = si.invoice_id
    JOIN public.medicines m ON m.id = si.medicine_id
    LEFT JOIN item_cost ic ON ic.id = si.id
    WHERE si.branch_id = v_branch
    GROUP BY si.invoice_id
  ),
  ret AS (
    SELECT r.invoice_id, round(COALESCE(sum(r.total), 0), 2) AS returned
    FROM public.sales_returns r
    JOIN inv i ON i.id = r.invoice_id
    WHERE r.branch_id = v_branch
      AND r.created_at >= p_from AND r.created_at <= p_to
    GROUP BY r.invoice_id
  ),
  receipts AS (
    SELECT round(COALESCE(sum(cr.amount), 0), 2) AS received
    FROM public.customer_receipts cr
    WHERE cr.branch_id = v_branch
      AND cr.status = 'posted'
      AND cr.created_at >= p_from AND cr.created_at <= p_to
  )
  SELECT
    i.id,
    i.invoice_no,
    i.member_id,
    i.rx_no,
    i.created_at,
    (i.created_at AT TIME ZONE 'Asia/Kolkata')::date,
    COALESCE(pr.full_name, 'Unknown'),
    COALESCE(c.name, 'Walk-in'),
    i.status,
    COALESCE(it.items, 0),
    COALESCE(it.qty, 0),
    COALESCE(it.medicines, ''),
    round(COALESCE(i.subtotal, 0) + COALESCE(i.discount, 0) + COALESCE(i.line_discount, 0), 2),
    round(COALESCE(i.discount, 0) + COALESCE(i.line_discount, 0), 2),
    round(COALESCE(i.total, 0) - COALESCE(i.tax, 0), 2),
    COALESCE(pm.cash, 0),
    COALESCE(pm.card, 0),
    COALESCE(pm.upi, 0),
    COALESCE(pm.credit, 0),
    pm.card_type,
    pm.card_last4,
    i.insurance_company,
    i.insurance_plan,
    round(COALESCE(i.insurance_amount, 0), 2),
    i.credit_company,
    CASE WHEN COALESCE(it.cost_complete, false) THEN COALESCE(it.cost, 0) ELSE NULL END,
    COALESCE(it.cost_complete, false),
    CASE WHEN COALESCE(it.cost_complete, false)
      THEN round(COALESCE(i.total, 0) - COALESCE(i.tax, 0) - COALESCE(it.cost, 0), 2)
      ELSE NULL END,
    CASE WHEN COALESCE(it.cost_complete, false) AND COALESCE(i.total, 0) - COALESCE(i.tax, 0) > 0
      THEN round((i.total - COALESCE(i.tax, 0) - COALESCE(it.cost, 0)) /
                 (i.total - COALESCE(i.tax, 0)) * 100, 2)
      ELSE NULL END,
    round(COALESCE(i.tax, 0), 2),
    round(COALESCE(i.total, 0), 2),
    COALESCE(rt.returned, 0),
    (SELECT received FROM receipts)
  FROM inv i
  LEFT JOIN public.profiles pr ON pr.id = i.created_by
  LEFT JOIN public.customers c ON c.id = i.customer_id
  LEFT JOIN pay pm ON pm.invoice_id = i.id
  LEFT JOIN item it ON it.invoice_id = i.id
  LEFT JOIN ret rt ON rt.invoice_id = i.id
  ORDER BY i.created_at, i.invoice_no
  LIMIT 20000;
END;
$$;

REVOKE ALL ON FUNCTION public.eod_report_rows(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.eod_report_rows(timestamptz, timestamptz) TO authenticated;

COMMENT ON COLUMN public.sales_invoices.member_id IS 'Optional member / insurance member reference used by End Of Day reports.';
COMMENT ON COLUMN public.sales_invoices.rx_no IS 'Optional prescription reference used by End Of Day reports.';
COMMENT ON COLUMN public.sales_invoices.insurance_company IS 'Optional insurance company label used by End Of Day reports.';
COMMENT ON COLUMN public.sales_invoices.insurance_plan IS 'Optional insurance plan label used by End Of Day reports.';
COMMENT ON COLUMN public.sales_invoices.credit_company IS 'Optional credit company label used by End Of Day reports.';
COMMENT ON COLUMN public.payments.card_last4 IS 'Last four digits only; never store a full payment card number.';

NOTIFY pgrst, 'reload schema';
