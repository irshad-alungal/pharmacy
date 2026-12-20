-- =============================================================================
-- 0061 · Version 100.5 · Re-apply "same batch, different expiry never stops a purchase"
--
-- Why: migration 0045 made a purchase bill acceptable when it shows a batch that already exists with a different
-- expiry (the batch takes the bill's expiry and the change is written to the audit log). Migration 0059 later
-- re-created confirm_purchase_v2 from its older text and brought the old check back:
--     "Batch X of Y already exists with a different expiry (…)".
-- The purchase form now shows only an information note for such lines, so the bill must be postable.
--
-- What it does: the same one-line patch as 0045, applied to the functions as they are now.
-- Nothing changes if they are already patched. Run after 0060. Safe to run more than once.
-- =============================================================================
DO $$
DECLARE
  f record; v_def text; v_new text; v_n integer := 0;
  v_old text := $o$IF b.expiry <> ex THEN RAISE EXCEPTION 'Batch % of % already exists with a different expiry (%)', bn, m.name, b.expiry; END IF;$o$;
  v_fix text := $n$IF b.expiry <> ex AND date_trunc('month', b.expiry) <> date_trunc('month', ex) THEN
        -- same batch number = same batch; the expiry on the purchase bill is used and the change is audited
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
