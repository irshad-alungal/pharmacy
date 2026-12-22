-- =============================================================================
-- 0062 · Version 100.7 · LIVE UPDATES — switch on Supabase Realtime for the tables the pages show
--
-- Every page now reloads its own figures the moment the database changes (a bill saved on any computer, a payment,
-- a stock change, a value edited directly in the Supabase table editor …). Supabase only announces changes of tables that are in
-- the publication "supabase_realtime"; this script puts the tables below in it. Nothing is changed in the tables themselves.
-- Row security still decides who receives what (a person only gets changes of rows they are allowed to read).
--
-- Safe to run more than once. A table that does not exist is skipped. Run after 0061.
-- Without it the pages still update by themselves every 20 seconds (badge "Auto 20s"); with it the badge says "Live".
-- =============================================================================
DO $$
DECLARE
  t text; n integer := 0;
  tables text[] := ARRAY[
    'account_opening_balances',
    'audit_logs',
    'branch_shop_status',
    'cash_movements',
    'customer_doctor_sheets',
    'customer_receipts',
    'daily_cash_closings',
    'daily_cash_openings',
    'dc_notes',
    'delivery_jobs',
    'delivery_person_presence',
    'expense_report_heads',
    'financial_ledger',
    'medicine_batches',
    'opening_stock_items',
    'opening_stock_sessions',
    'party_opening_balances',
    'pharmacy_doc_categories',
    'pharmacy_doc_folders',
    'pharmacy_documents',
    'purchase_drafts',
    'purchase_invoices',
    'purchase_items',
    'purchase_order_items',
    'purchase_orders',
    'purchase_return_items',
    'purchase_returns',
    'sales_invoices',
    'sales_items',
    'sales_return_items',
    'sales_returns',
    'shop_notes',
    'staff_attendance',
    'staff_details',
    'staff_leaves',
    'stock_movements',
    'stock_transfers',
    'storage_locations',
    'supplier_payments',
    'whatsapp_campaigns',
    'whatsapp_messages',
    'whatsapp_settings',
    'whatsapp_templates'
  ];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;
  FOREACH t IN ARRAY tables LOOP
    IF to_regclass('public.' || t) IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      n := n + 1;
    END IF;
  END LOOP;
  RAISE NOTICE '% table(s) added to supabase_realtime', n;
END $$;

-- Check: every listed table should say true
SELECT t AS table_name,
       EXISTS (SELECT 1 FROM pg_publication_tables p WHERE p.pubname = 'supabase_realtime' AND p.schemaname = 'public' AND p.tablename = t) AS live
FROM unnest(ARRAY[
    'account_opening_balances',
    'audit_logs',
    'branch_shop_status',
    'cash_movements',
    'customer_doctor_sheets',
    'customer_receipts',
    'daily_cash_closings',
    'daily_cash_openings',
    'dc_notes',
    'delivery_jobs',
    'delivery_person_presence',
    'expense_report_heads',
    'financial_ledger',
    'medicine_batches',
    'opening_stock_items',
    'opening_stock_sessions',
    'party_opening_balances',
    'pharmacy_doc_categories',
    'pharmacy_doc_folders',
    'pharmacy_documents',
    'purchase_drafts',
    'purchase_invoices',
    'purchase_items',
    'purchase_order_items',
    'purchase_orders',
    'purchase_return_items',
    'purchase_returns',
    'sales_invoices',
    'sales_items',
    'sales_return_items',
    'sales_returns',
    'shop_notes',
    'staff_attendance',
    'staff_details',
    'staff_leaves',
    'stock_movements',
    'stock_transfers',
    'storage_locations',
    'supplier_payments',
    'whatsapp_campaigns',
    'whatsapp_messages',
    'whatsapp_settings',
    'whatsapp_templates'
  ]) AS t
ORDER BY 1;
