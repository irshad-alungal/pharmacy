-- =============================================================================
-- 0041 · Version 84
--   1. Print & Invoice: Instagram ID and website printed in the bill footer.
--   2. New address https://pallikkalpharmacy.in — every saved link that still points to
--      https://irshad-alungal.github.io/pharmacy/ is changed, and the old address can no
--      longer be saved again for customer invoice links.
-- Safe to run more than once. Run after 0040.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1 · Settings: invoice.instagram and invoice.website
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._settings_defaults()
RETURNS jsonb LANGUAGE sql IMMUTABLE
AS $$ SELECT jsonb_build_object(
  'general', jsonb_build_object('language', 'en', 'date_format', 'DD MMM YYYY', 'time_format', '12h', 'currency', 'INR',
                                'low_stock_alerts', true, 'expiry_alerts', true, 'auto_backup', false, 'invoice_logo', true),
  'invoice', jsonb_build_object('default_format', 'thermal', 'show_gstin', true, 'show_drug_licence', true, 'show_patient', true,
                                'terms', '', 'show_upi', false, 'signature_line', false,
                                'qr_mode', 'whatsapp', 'qr_link', '', 'qr_phone', '', 'qr_caption', '',
                                'instagram', '', 'website', 'pallikkalpharmacy.in'),
  'payments', jsonb_build_object('enabled', jsonb_build_array('cash','card','upi','wallet','credit','split'), 'default_method', 'cash',
                                 'upi_id', '', 'upi_name', ''),
  'notifications', jsonb_build_object('expiry_days', 30, 'deliveries', true, 'expense_drafts', true, 'deactivations', true, 'backup_reminder', true),
  'license', jsonb_build_object('type', 'Professional', 'valid_to', '', 'licensed_to', ''),
  'support', jsonb_build_object('name', '', 'phone', '', 'email', '', 'website', '')
) $$;

DO $$
DECLARE f record; v_def text; v_new text;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = '_settings_clean' LOOP
    v_def := pg_get_functiondef(f.oid);
    IF position('Instagram ID' IN v_def) = 0 THEN
      v_new := replace(v_def, $o$IF length(r->>'terms') > 500 THEN RAISE EXCEPTION 'Terms can be up to 500 characters'; END IF;$o$,
        $n$IF length(r->>'terms') > 500 THEN RAISE EXCEPTION 'Terms can be up to 500 characters'; END IF;
    r := jsonb_set(r, '{instagram}', to_jsonb(regexp_replace(regexp_replace(trim(r->>'instagram'), '^https?://(www\.)?instagram\.com/', '', 'i'), '^@+|[/?#].*$', '', 'g')));
    r := jsonb_set(r, '{website}', to_jsonb(regexp_replace(regexp_replace(trim(r->>'website'), '^https?://(www\.)?', '', 'i'), '/+$', '')));
    IF r->>'instagram' <> '' AND r->>'instagram' !~ '^[A-Za-z0-9._]{1,30}$' THEN RAISE EXCEPTION 'Instagram ID can have letters, numbers, dots and underscores (up to 30)'; END IF;
    IF length(r->>'website') > 120 OR (r->>'website' <> '' AND r->>'website' ~ '\s') THEN RAISE EXCEPTION 'Website looks wrong, e.g. pallikkalpharmacy.in'; END IF;$n$);
      IF v_new <> v_def THEN EXECUTE v_new; END IF;
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 2 · New address: replace the old GitHub address everywhere it was saved
--     (WhatsApp invoice-link address, prepared messages, templates, home-page and
--      print settings, QR link …). Every text / json column of every table is checked.
--     Tables that refuse changes (e.g. the append-only audit log) keep their history.
-- -----------------------------------------------------------------------------
DO $$
DECLARE c record; n bigint; v_total bigint := 0;
  v_set text;
BEGIN
  FOR c IN
    SELECT a.table_schema, a.table_name, a.column_name, a.data_type
    FROM information_schema.columns a JOIN information_schema.tables t
      ON t.table_schema = a.table_schema AND t.table_name = a.table_name AND t.table_type = 'BASE TABLE'
    WHERE a.table_schema = 'public' AND a.data_type IN ('text', 'character varying', 'jsonb', 'json')
      AND a.is_generated = 'NEVER'
      AND a.table_name NOT IN ('audit_log', 'audit_logs')
  LOOP
    v_set := format($f$%1$I = regexp_replace(regexp_replace(%1$I::text,
                 'https?://irshad-alungal\.github\.io/pharmacy/?', 'https://pallikkalpharmacy.in/', 'gi'),
                 'irshad-alungal\.github\.io/pharmacy/?', 'pallikkalpharmacy.in/', 'gi')::%2$s$f$, c.column_name,
             CASE c.data_type WHEN 'character varying' THEN 'varchar' ELSE c.data_type END);
    BEGIN
      EXECUTE format('UPDATE %I.%I SET %s WHERE %I::text ILIKE %L', c.table_schema, c.table_name, v_set, c.column_name, '%irshad-alungal.github.io%');
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN RAISE NOTICE 'Updated % row(s) in %.%', n, c.table_name, c.column_name; v_total := v_total + n; END IF;
    EXCEPTION WHEN others THEN
      RAISE NOTICE 'Skipped %.% (%)', c.table_name, c.column_name, SQLERRM;
    END;
  END LOOP;
  RAISE NOTICE 'Old address replaced in % row(s) in total', v_total;
END $$;

-- The customer-invoice address is fixed to the new site from now on.
DO $$
BEGIN
  IF to_regclass('public.whatsapp_settings') IS NOT NULL THEN
    UPDATE public.whatsapp_settings SET base_url = 'https://pallikkalpharmacy.in/'
    WHERE base_url IS DISTINCT FROM 'https://pallikkalpharmacy.in/'
      AND (base_url IS NULL OR base_url !~* '^https?://(localhost|127\.0\.0\.1)');
  END IF;
END $$;

-- An old browser tab still open on the GitHub address cannot save it again.
DO $$
DECLARE f record; v_def text; v_new text;
  v_line text := $l$v_base := nullif(trim(COALESCE(p_base_url, '')), '');$l$;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('whatsapp_queue_invoice', 'invoice_share_link') LOOP
    v_def := pg_get_functiondef(f.oid);
    IF position('pallikkalpharmacy.in' IN v_def) = 0 AND position(v_line IN v_def) > 0 THEN
      v_new := replace(v_def, v_line, v_line || $n$
  v_base := regexp_replace(v_base, '^https?://[^/]*github\.io/pharmacy/', 'https://pallikkalpharmacy.in/', 'i');$n$);
      EXECUTE v_new;
    END IF;
  END LOOP;
END $$;

-- Check: every row should say 0 / true
SELECT 'settings defaults have instagram + website' AS check_name,
       (public._settings_defaults()->'invoice' ? 'instagram' AND public._settings_defaults()->'invoice' ? 'website')::text AS result
UNION ALL
SELECT 'invoice-link functions use the new address',
       (SELECT count(*) = 2 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('whatsapp_queue_invoice', 'invoice_share_link')
          AND pg_get_functiondef(p.oid) LIKE '%pallikkalpharmacy.in%')::text;
