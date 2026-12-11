-- =============================================================================
-- 0055 · Version 99.6 · Automatic copy of the database to a folder on each computer
--   Each computer can keep a full copy of the branch's data in a folder chosen once
--   (Settings → This Computer · Sync, or the sync button in Billing). The first copy downloads
--   everything; after that only rows changed since the last copy are downloaded (every 30 min by
--   default), and a full refresh runs every 7 days so deleted rows disappear too.
--
--   This migration:
--     • adds updated_at (+ trigger) to every branch table, so changes can be found
--       (no default → instant on big tables; old rows stay NULL and come with the full copy)
--     • folder_copy_policy() / folder_copy_policy_save(p_staff) — who may copy:
--         Admin / Super Admin: every table.
--         Billing staff: only if an admin allows it, and only billing tables
--         (medicines, stock, customers, sales, returns, receipts, held bills).
--     • folder_copy_manifest() — the tables this login may copy, with row counts
--     • folder_copy_rows(p_table, p_since, p_after, p_limit) — rows in pages of up to 2000
-- Run after 0054. Safe to run more than once.
-- =============================================================================

CREATE OR REPLACE FUNCTION public._fc_touch()
RETURNS trigger LANGUAGE plpgsql
AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'branch_id')
      AND c.relname NOT IN ('medicines', 'medicine_batches')          -- done in 0053
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS updated_at timestamptz', t);
    EXECUTE format('GRANT SELECT (updated_at) ON public.%I TO authenticated', t);
    EXECUTE format('DROP TRIGGER IF EXISTS fc_touch_updated_at ON public.%I', t);
    EXECUTE format('CREATE TRIGGER fc_touch_updated_at BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public._fc_touch()', t);
  END LOOP;
END $$;

-- Who may copy ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.folder_copy_policy()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  v_role text := COALESCE(public.my_role(), '');
  v_staff boolean := COALESCE((SELECT (s.value->>'staff')::boolean FROM public.pharmacy_settings s WHERE s.branch_id = v_branch AND s.key = 'folder_copy'), false);
  v_admin boolean := v_role IN ('super_admin', 'admin');
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Not signed in'; END IF;
  RETURN jsonb_build_object('role', v_role, 'admin', v_admin, 'staff_allowed', v_staff,
    'allowed', v_admin OR v_staff, 'scope', CASE WHEN v_admin THEN 'all' WHEN v_staff THEN 'billing' ELSE 'none' END);
END $$;
REVOKE ALL ON FUNCTION public.folder_copy_policy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.folder_copy_policy() TO authenticated;

CREATE OR REPLACE FUNCTION public.folder_copy_policy_save(p_staff boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._settings_admin(); v_before jsonb;
BEGIN
  SELECT value INTO v_before FROM public.pharmacy_settings WHERE branch_id = v_branch AND key = 'folder_copy';
  INSERT INTO public.pharmacy_settings(branch_id, key, value, updated_by, updated_at)
  VALUES (v_branch, 'folder_copy', jsonb_build_object('staff', COALESCE(p_staff, false)), auth.uid(), now())
  ON CONFLICT (branch_id, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  INSERT INTO public.audit_logs(branch_id, user_id, action, entity_type, entity_id, before_data, after_data)
  VALUES (v_branch, auth.uid(), 'settings_saved', 'settings', 'folder_copy', v_before, jsonb_build_object('staff', COALESCE(p_staff, false)));
  RETURN public.folder_copy_policy();
END $$;
REVOKE ALL ON FUNCTION public.folder_copy_policy_save(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.folder_copy_policy_save(boolean) TO authenticated;

-- Tables this login may copy -------------------------------------------------------
CREATE OR REPLACE FUNCTION public._fc_tables()
RETURNS TABLE (tbl text, branch_col boolean, id_type text, has_updated boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  p jsonb := public.folder_copy_policy();
  billing text[] := ARRAY['medicines','medicine_batches','customers','customer_receipts','customer_doctor_sheets',
                          'sales_invoices','sales_items','payments','sales_returns','sales_return_items','held_bills',
                          'daily_cash_openings','daily_cash_closings'];
BEGIN
  IF NOT (p->>'allowed')::boolean THEN RAISE EXCEPTION 'Not authorised: ask an Admin to allow the folder copy for staff logins'; END IF;
  RETURN QUERY
  SELECT c.relname::text,
         EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'branch_id'),
         (SELECT k.data_type::text FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'id'),
         EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'updated_at')
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r'
    AND c.relname NOT IN ('settings_backups', 'login_attempts', 'stock_reservations')
    AND (
      (EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_schema = 'public' AND k.table_name = c.relname AND k.column_name = 'branch_id')
        AND (p->>'scope' = 'all' OR c.relname = ANY (billing)))
      OR (p->>'scope' = 'all' AND c.relname IN ('categories','manufacturers','storage_locations','units','unit_conversions','gst_rate_slabs','roles','role_permissions','branches'))
    )
  ORDER BY 1;
END $$;
REVOKE ALL ON FUNCTION public._fc_tables() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.folder_copy_manifest()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  r record; c bigint; out jsonb := '[]'::jsonb;
BEGIN
  FOR r IN SELECT * FROM public._fc_tables() LOOP
    IF r.tbl = 'branches' THEN c := 1;
    ELSIF r.branch_col THEN EXECUTE format('SELECT count(*) FROM public.%I WHERE branch_id = $1', r.tbl) INTO c USING v_branch;
    ELSE EXECUTE format('SELECT count(*) FROM public.%I', r.tbl) INTO c; END IF;
    out := out || jsonb_build_array(jsonb_build_object('table', r.tbl, 'rows', c, 'has_id', r.id_type IS NOT NULL, 'incremental', r.has_updated AND r.id_type IS NOT NULL));
  END LOOP;
  RETURN jsonb_build_object('now', now(), 'policy', public.folder_copy_policy(),
    'branch', (SELECT name FROM public.branches WHERE id = v_branch), 'branch_id', v_branch, 'tables', out);
END $$;
REVOKE ALL ON FUNCTION public.folder_copy_manifest() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.folder_copy_manifest() TO authenticated;

-- Rows of one table, in pages (keyset on id). p_since = null → all rows; otherwise rows changed
-- since then (tables without updated_at or id always come whole).
CREATE OR REPLACE FUNCTION public.folder_copy_rows(p_table text, p_since timestamptz DEFAULT NULL, p_after text DEFAULT NULL, p_limit int DEFAULT 2000)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public.my_branch_id();
  r record; w text := 'true'; q text; rows jsonb; n int; v_last text; lim int := least(greatest(coalesce(p_limit, 2000), 1), 5000);
BEGIN
  SELECT * INTO r FROM public._fc_tables() t WHERE t.tbl = p_table;
  IF NOT FOUND THEN RAISE EXCEPTION 'Table % is not part of the folder copy', p_table; END IF;
  IF r.tbl = 'branches' THEN w := format('x.id = %L', v_branch);
  ELSIF r.branch_col THEN w := format('x.branch_id = %L', v_branch); END IF;
  IF p_since IS NOT NULL AND r.has_updated AND r.id_type IS NOT NULL THEN w := w || format(' AND x.updated_at >= %L', p_since); END IF;
  IF r.id_type IS NULL THEN
    EXECUTE format('SELECT COALESCE(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) FROM public.%I x WHERE %s', r.tbl, w) INTO rows;
    RETURN jsonb_build_object('rows', rows, 'next', null, 'whole', true);
  END IF;
  IF p_after IS NOT NULL THEN
    w := w || CASE WHEN r.id_type = 'uuid' THEN format(' AND x.id > %L::uuid', p_after)
                   WHEN r.id_type IN ('bigint','integer','smallint') THEN format(' AND x.id > %L::bigint', p_after)
                   ELSE format(' AND x.id::text > %L', p_after) END;
  END IF;
  q := format('SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.id), ''[]''::jsonb), count(*), max(x.id::text) FROM (SELECT * FROM public.%I x WHERE %s ORDER BY x.id LIMIT %s) x',
              r.tbl, w, lim);
  EXECUTE q INTO rows, n, v_last;
  -- max(id::text) is not the last id for numbers; take it from the page itself
  IF n > 0 THEN v_last := rows->(n - 1)->>'id'; END IF;
  RETURN jsonb_build_object('rows', rows, 'next', CASE WHEN n = lim THEN v_last END, 'whole', p_since IS NULL OR NOT (r.has_updated AND r.id_type IS NOT NULL));
END $$;
REVOKE ALL ON FUNCTION public.folder_copy_rows(text, timestamptz, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.folder_copy_rows(text, timestamptz, text, int) TO authenticated;

NOTIFY pgrst, 'reload schema';
