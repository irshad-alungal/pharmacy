-- =============================================================================
-- PALLIKKAL PHARMACY · Clear all TEST data before going live
-- -----------------------------------------------------------------------------
-- Run in Supabase → SQL editor (works with version 87, migrations up to 0044). Can be run again any time.
-- BEFORE running: download a backup (Supabase → Database → Backups, or in the app
-- Settings → Backup & Data → Download backup). This cannot be undone.
--
-- KEPT (nothing changes):
--   • Admin and staff accounts, logins and passwords, roles and permissions
--     (profiles, auth users, roles, permissions, role_permissions)
--   • Staff details, staff attendance and leave, staff documents, staff photos
--   • Pharmacy / branch details, contact numbers, GSTIN, drug licence, logo
--   • All settings: billing, print & invoice, payment methods, website, delivery,
--     WhatsApp settings and templates, documents settings and folders
--   • Setup lists: categories, manufacturers, units, unit conversions,
--     storage locations, GST rates, expense categories, document categories
--   • Shop open / closed switch, delivery staff online status, sign-in history
--
-- DELETED (all test entries):
--   • Bills, bill items, payments, sales returns (credit notes), held bills,
--     deliveries, shared invoice links, doctor sheets
--   • Customers, customer payments, customer / supplier opening balances
--   • Distributors, purchases, purchase items, purchase orders, drafts,
--     purchase returns (debit notes), supplier payments, supplier documents
--   • Medicines, batches, stock, stock movements, transfers, initial stock,
--     medicine photos records, deactivation requests
--   • Expenses, expense receipts, finance ledger, bank / cash opening balances,
--     daily opening and closing balances
--   • Debit / credit notes, Notes (customer requests and reminders)
--   • WhatsApp messages and campaigns, report history, backup history,
--     audit log of the test period, non-staff pharmacy documents
--
-- NUMBERING starts again: bill no. YYYY-MM-DD-0001, purchase order no. 1,
-- credit note / receipt / payment numbers from 1.
--
-- OPTIONS: change false → true below to keep a list you already entered for real.
-- =============================================================================
DO $reset$
DECLARE
  keep_medicines    boolean := false;  -- true = keep the medicine list (names, categories, discount); stock is still cleared
  keep_distributors boolean := false;  -- true = keep the distributor list (purchases are still cleared)
  keep_customers    boolean := false;  -- true = keep the customer list (bills and dues are still cleared)
  keep_audit_log    boolean := false;  -- true = keep the audit log of the test period

  wipe text[] := ARRAY[
    -- sales
    'payments', 'sales_return_items', 'sales_returns', 'sales_items', 'sales_invoices', 'held_bills',
    'stock_reservations', 'delivery_jobs', 'invoice_share_links', 'customer_doctor_sheets', 'daily_invoice_counters',
    -- inventory cost tracking
    'inventory_customer_return_allocations', 'inventory_purchase_return_allocations', 'inventory_sale_allocations',
    'inventory_adjustment_allocations', 'inventory_cost_layers',
    -- purchases
    'purchase_return_items', 'purchase_returns', 'supplier_payments', 'purchase_documents', 'purchase_items',
    'purchase_invoices', 'purchase_order_items', 'purchase_orders', 'purchase_drafts', 'purchase_no_counters',
    -- stock
    'stock_movements', 'stock_transfers', 'opening_stock_items', 'opening_stock_sessions', 'medicine_batches',
    'medicine_deactivation_requests',
    -- money
    'customer_receipts', 'party_opening_balances', 'expense_receipts', 'expenses', 'financial_ledger',
    'account_opening_balances', 'daily_cash_openings', 'daily_cash_closings',
    -- other
    'whatsapp_messages', 'whatsapp_campaigns', 'report_runs', 'settings_backups', 'shop_notes',
    'dc_notes', 'dc_note_counters'
  ];
  t text; list text := ''; n bigint; total bigint := 0; seq text;
BEGIN
  IF NOT keep_medicines    THEN wipe := wipe || ARRAY['medicine_images', 'medicines']; END IF;
  IF NOT keep_distributors THEN wipe := wipe || ARRAY['distributors']; END IF;
  IF NOT keep_customers    THEN wipe := wipe || ARRAY['customers']; END IF;
  IF NOT keep_audit_log    THEN wipe := wipe || ARRAY['audit_logs']; END IF;

  -- Only tables that exist in this database; count what is removed.
  FOREACH t IN ARRAY wipe LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      total := total + n;
      IF n > 0 THEN RAISE NOTICE '% : % row(s) deleted', rpad(t, 38), n; END IF;
      list := list || CASE WHEN list = '' THEN '' ELSE ', ' END || format('public.%I', t);
    END IF;
  END LOOP;

  -- One statement, all or nothing. TRUNCATE also clears the append-only audit log and ledger.
  -- No CASCADE: if any other table still points at these rows, nothing is deleted and the error names it.
  EXECUTE 'TRUNCATE TABLE ' || list || ' RESTART IDENTITY';

  -- Pharmacy documents: keep staff documents, delete the rest.
  IF to_regclass('public.pharmacy_documents') IS NOT NULL THEN
    DELETE FROM public.pharmacy_documents WHERE category IS DISTINCT FROM 'staff';
    GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
    IF n > 0 THEN RAISE NOTICE '% : % row(s) deleted', rpad('pharmacy_documents (not staff)', 38), n; END IF;
  END IF;

  -- Kept medicines: clear stock-derived prices so the first real purchase sets them.
  IF keep_medicines AND to_regclass('public.medicines') IS NOT NULL THEN
    UPDATE public.medicines SET purchase_price = NULL WHERE purchase_price IS NOT NULL;
  END IF;

  -- Number series start again at 1.
  FOREACH seq IN ARRAY ARRAY['invoice_seq', 'sales_return_doc_seq', 'finance_doc_seq'] LOOP
    IF to_regclass('public.' || seq) IS NOT NULL THEN EXECUTE format('ALTER SEQUENCE public.%I RESTART WITH 1', seq); END IF;
  END LOOP;

  RAISE NOTICE 'Done: % test row(s) deleted. Staff, admin, settings and setup lists are unchanged.', total;
END
$reset$;

-- -----------------------------------------------------------------------------
-- Result: what is left. Business tables should show 0; staff and settings rows remain.
-- -----------------------------------------------------------------------------
SELECT 'Admin & staff accounts (active)' AS item, count(*)::text AS count FROM public.profiles WHERE is_active
UNION ALL SELECT 'Pharmacy / branch', count(*)::text FROM public.branches
UNION ALL SELECT 'Settings rows', count(*)::text FROM public.pharmacy_settings
UNION ALL SELECT 'Categories / manufacturers / units', (SELECT count(*) FROM public.categories) || ' / ' || (SELECT count(*) FROM public.manufacturers) || ' / ' || (SELECT count(*) FROM public.units)
UNION ALL SELECT 'Medicines', count(*)::text FROM public.medicines
UNION ALL SELECT 'Medicine batches (stock)', count(*)::text FROM public.medicine_batches
UNION ALL SELECT 'Customers', count(*)::text FROM public.customers
UNION ALL SELECT 'Distributors', count(*)::text FROM public.distributors
UNION ALL SELECT 'Bills', count(*)::text FROM public.sales_invoices
UNION ALL SELECT 'Sales returns', count(*)::text FROM public.sales_returns
UNION ALL SELECT 'Purchases', count(*)::text FROM public.purchase_invoices
UNION ALL SELECT 'Purchase returns', count(*)::text FROM public.purchase_returns
UNION ALL SELECT 'Expenses', count(*)::text FROM public.expenses
UNION ALL SELECT 'Finance ledger', count(*)::text FROM public.financial_ledger
UNION ALL SELECT 'Daily opening / closing balances', (SELECT count(*) FROM public.daily_cash_openings) || ' / ' || (SELECT count(*) FROM public.daily_cash_closings);
