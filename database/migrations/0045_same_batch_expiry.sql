-- =============================================================================
-- 0045 · Version 89 · Same batch number with a different expiry no longer stops a purchase
--
-- Before: "Batch 11260566 of ASCORIL D SYRUP 100 ML already exists with a different expiry (2028-03-30)"
--         and the purchase could not be posted.
-- Now:    the same batch number of the same medicine is treated as the same batch:
--           * same month and year (e.g. 30-03-2028 vs 31-03-2028) → the stock is simply added; nothing changes;
--           * a different month → the stock is added and the batch takes the expiry printed on the purchase bill.
--             The old and new expiry are written to the audit log ("batch_expiry_changed").
-- Applies to new purchases (confirm_purchase_v2) and to Admin purchase edits (purchase_edit).
-- Run after 0043. Safe to run more than once.
-- =============================================================================
DO $$
DECLARE
  f record; v_def text; v_new text; v_n integer := 0;
  v_old text := $o$IF b.expiry <> ex THEN RAISE EXCEPTION 'Batch % of % already exists with a different expiry (%)', bn, m.name, b.expiry; END IF;$o$;
  v_fix text := $n$IF b.expiry <> ex AND date_trunc('month', b.expiry) <> date_trunc('month', ex) THEN
        -- v89: same batch number = same batch; the expiry on the purchase bill is used and the change is audited
        INSERT INTO public.audit_logs (branch_id, user_id, action, entity_type, entity_id, reason, before_data, after_data)
        VALUES (v_branch, auth.uid(), 'batch_expiry_changed', 'medicine_batch', b.id::text,
                'Purchase bill shows a different expiry for batch ' || bn || ' of ' || m.name,
                jsonb_build_object('expiry', b.expiry), jsonb_build_object('expiry', ex));
        UPDATE public.medicine_batches SET expiry = ex WHERE id = b.id;
      END IF;$n$;
BEGIN
  FOR f IN SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('confirm_purchase_v2', 'purchase_edit') LOOP
    v_def := pg_get_functiondef(f.oid);
    IF position(v_old IN v_def) > 0 THEN
      v_new := replace(v_def, v_old, v_fix);
      EXECUTE v_new;
      v_n := v_n + 1;
      RAISE NOTICE '% updated', f.proname;
    END IF;
  END LOOP;
  RAISE NOTICE '% function(s) updated', v_n;
END $$;

-- Check: should say true
SELECT 'purchases accept a known batch with a different expiry' AS check_name,
  (NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname IN ('confirm_purchase_v2', 'purchase_edit')
                 AND p.prosrc LIKE '%already exists with a different expiry%'))::text AS result;
