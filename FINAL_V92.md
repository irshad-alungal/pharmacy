# Pallikkal Pharmacy · Version 92

## Previous-day sales bills (Admin)
For days when the printer or the system was down and you wrote paper bills.

**How to use:** Billing → under the payment buttons, tick **Previous-day bill**:
1. **Bill date:** defaults to yesterday. You can pick any day up to 30 days back.
2. **Time:** the time written on the paper bill (default 8:00 PM).
3. **Reason:** for example "Printer not working". This is required.
4. Add the medicines and payment as usual, then press **Generate Bill for DD-MM-YYYY**.

**What happens:**
- **Bill number:** the bill gets that day's number (for example `2026-12-06-0023`, the next number of that day).
- **Reports:** the bill, payment, stock movement, profit (FIFO cost) and ledger are all dated to that day, so the day's sales, GST and profit reports include it.
- **Stock:** taken from the stock you have now.
- **Several paper bills:** the option stays on (same date and reason) until you untick it, so you can enter them one after another. The top bar turns yellow while it is on.
- **Sales → bill details:** shows "Previous-day bill · entered <real date/time> · <reason>".
- **Audit Log:** every previous-day bill is saved as `sale_previous_day`.

**Limits:**
- **Admin only:** staff do not see the option.
- **Date range:** not in the future, and not older than 30 days.
- **Closed days:** not allowed for a day that is already closed with Day Close. Enter the bills before closing that day.
- **Normal billing:** unchanged.

## Install
1. Supabase → SQL Editor: run `database/migrations/0048_previous_day_bills.sql`. It is safe to run more than once.
2. Run `database/diagnostics/verify_final_v92.sql`. Every row should be `true`; row 49 is the new check.
3. Upload `PALLIKKAL_PHARMACY_v92_hosting_upload.zip` to Hostinger `public_html` (extract, replace files). Press Ctrl + F5 on every device.

## Tests
- **Database (live-replica):** 22/22 pass. Checks the numbering, the dates on every record, staff blocked, reason required, future / 30-day / closed-day limits, and that normal billing afterwards is unaffected.
- **Browser:** the new previous_day_bill_flow passes 11/11. Billing, sales, bill edit, day close, returns, finance and reports all pass.
