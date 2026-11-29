# Going live — clear the test data

1. **Back up first.** In the app: Settings → Backup & Data → Download backup. (Paid Supabase plans also have Database → Backups.)
2. **Supabase → SQL editor → run `database/maintenance/reset_test_data_for_go_live.sql`.**
   - Deletes all test bills, returns, customers, distributors, purchases, medicines and stock, expenses, finance entries, opening/closing balances, WhatsApp messages and the test audit log.
   - Keeps admin and staff accounts and passwords, roles, staff details / attendance / leave / documents, pharmacy details, all settings, and setup lists (categories, manufacturers, units, GST rates, expense categories).
   - Numbering starts again: bill `YYYY-MM-DD-0001`, purchase order no. 1.
   - Already entered your real medicine list (or distributors / customers)? Change `keep_medicines` (or `keep_distributors`, `keep_customers`) from `false` to `true` at the top before running.
   - The table at the end should show 0 for bills, purchases, stock, etc.
3. *(Optional)* Run `database/maintenance/storage_leftover_files.sql` to see old uploaded test files (medicine photos, bill scans) and delete them in Supabase → Storage. They are hidden in the app and only use space.
4. Everyone signs in again. The first sign-in asks for the morning opening balance. Then enter the opening stock (Inventory → Initial stock) or the first purchase bills, and start billing.
