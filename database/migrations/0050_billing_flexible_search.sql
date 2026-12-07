-- =============================================================================
-- 0050 · Version 95 · Flexible medicine search in Billing
--   Spaces, hyphens, dots and brackets are ignored, word order does not matter, and letters / numbers
--   may be typed together or apart:
--     "K-GLIM"  is found by  K-GLIM · K - GLIM · K GLIM · KGLIM · GLIM · glim k
--     "GLIMIPREX 2 MG" is found by  glimiprex 2 · glim2 · GLIMI 2mg
--   Searches name, strength, brand, generic name and barcode. Best matches first (name starts with the
--   text, then a word starts with it, then contains, then all words found).
--   Same branch / active / permission rules as before (runs with the user's own rights: RLS applies).
-- Run after 0049. Safe to run more than once. Billing still works without it (simpler search).
-- =============================================================================

CREATE OR REPLACE FUNCTION public._search_norm(p text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT regexp_replace(lower(COALESCE(p, '')), '[^a-z0-9]+', '', 'g') $$;

-- words of the search text; letters and numbers typed together are split: "glim2mg" → glim, 2, mg
CREATE OR REPLACE FUNCTION public._search_words(p text)
RETURNS text[] LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT COALESCE(array_agg(w), '{}') FROM unnest(regexp_split_to_array(
    regexp_replace(regexp_replace(lower(COALESCE(p, '')), '([a-z])([0-9])', '\1 \2', 'g'), '([0-9])([a-z])', '\1 \2', 'g'),
    '[^a-z0-9]+')) w WHERE w <> ''
$$;

CREATE OR REPLACE FUNCTION public.billing_find_medicines(p_q text, p_limit integer DEFAULT 12)
RETURNS jsonb LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_raw text := trim(COALESCE(p_q, ''));
  v_n text := public._search_norm(p_q);
  v_w text[] := public._search_words(p_q);
  v_lim int := LEAST(GREATEST(COALESCE(p_limit, 12), 1), 50);
BEGIN
  IF length(v_n) < 2 AND v_raw !~ '^[0-9]{4,}$' THEN RETURN '[]'::jsonb; END IF;
  RETURN COALESCE((SELECT jsonb_agg(x ORDER BY rk, nm) FROM (
    SELECT to_jsonb(m) - 'rk' - 'nm' AS x, rk, nm FROM (
      SELECT md.id, md.name, md.strength, md.barcode, md.brand, md.mrp, md.selling_price, md.shelf_location, md.tax_rate,
             md.need_doctor_sheet, md.dosage_form, md.discount_percentage, md.discount_amount,
             lower(md.name) AS nm,
             CASE
               WHEN md.barcode IS NOT NULL AND md.barcode = v_raw THEN 0
               WHEN public._search_norm(md.name) LIKE v_n || '%' THEN 1
               WHEN public._search_norm(md.name || ' ' || COALESCE(md.strength, '')) LIKE '%' || v_n || '%'
                    AND v_w[1] IS NOT NULL AND lower(md.name) ~ ('(^|[^a-z0-9])' || v_w[1]) THEN 2
               WHEN public._search_norm(md.name || ' ' || COALESCE(md.strength, '')) LIKE '%' || v_n || '%' THEN 3
               WHEN public._search_norm(COALESCE(md.brand, '')) LIKE '%' || v_n || '%'
                 OR public._search_norm(COALESCE(md.generic_name, '')) LIKE '%' || v_n || '%' THEN 4
               ELSE 5 END AS rk
      FROM public.medicines md
      WHERE md.branch_id = public.my_branch_id() AND md.active
        AND (
          (md.barcode IS NOT NULL AND md.barcode = v_raw)
          OR public._search_norm(md.name || ' ' || COALESCE(md.strength, '')) LIKE '%' || v_n || '%'
          OR public._search_norm(COALESCE(md.brand, '')) LIKE '%' || v_n || '%'
          OR public._search_norm(COALESCE(md.generic_name, '')) LIKE '%' || v_n || '%'
          OR (cardinality(v_w) > 0 AND NOT EXISTS (
                SELECT 1 FROM unnest(v_w) w
                WHERE position(w IN public._search_norm(md.name || ' ' || COALESCE(md.strength, '') || ' ' || COALESCE(md.brand, '') || ' ' || COALESCE(md.generic_name, ''))) = 0))
        )
      ORDER BY rk, lower(md.name)
      LIMIT v_lim
    ) m
  ) s), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.billing_find_medicines(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_find_medicines(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public._search_norm(text), public._search_words(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
