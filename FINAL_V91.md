# Pallikkal Pharmacy · Version 91

## 1. Initial Stock: Qty is the total stock (fix)
- **Qty = total stock in units.** It is no longer multiplied by Pack. Typing Pack 10 and Qty 200 gives **200** units, not 2,000.
- **Pack is only used for prices:**
  - Urate = Srate ÷ Pack
  - unit cost = Prate ÷ Pack
  - Net Amount = Prate ÷ Pack × Qty
- **Purchase bills are unchanged:** stock = Pack × Qty.
- **Excel template:** the "How to fill" sheet and the samples now say Qty = total units.
- **Existing batch numbers:** if a batch number already exists for the medicine (for example from a purchase), the initial stock joins that batch instead of stopping.

## 2. Edit the initial stock after submitting (Admin)
Inventory → Initial Stock → **Edit initial stock**:
- **What can change:** every column of every row (medicine, distributor, batch, pack, qty, expiry, Srate, Prate, Urate, GST %).
- **Rows:** add new rows and remove rows.
- **Saving:** write a reason and press **Save changes**. The edit is saved in the Audit Log with the stock before and after.
- **Automatic corrections:** stock and cost layers are corrected automatically.
- **Sold stock:** if some of a row's stock is already sold, the row can't be removed or moved to another medicine, and its qty can't go below what is sold.

## 3. Start again with clean data (keeps Admin and staff)
Your test data was entered with the old Qty rule, so clear it and enter it again:
1. In the app, download a backup (Settings → Backup & Data).
2. Supabase → SQL Editor: run `database/maintenance/reset_test_data_for_go_live.sql`.
   - **Deleted:** medicines, batches, stock, initial stock, purchases, sales, returns, payments, notes, customers, distributors and the finance ledger.
   - **Kept:** Admin and staff accounts, staff details and all settings.
3. Run `0047_initial_stock_units_and_edit.sql` (and 0043–0046 if not run yet), then `verify_final_v91.sql`. Every row should be `true`.
4. Upload the hosting zip to Hostinger `public_html` and press Ctrl + F5 on every device.
5. Enter the initial stock again. **Qty = total units.**
