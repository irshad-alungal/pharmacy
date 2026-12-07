# Pallikkal Pharmacy · Version 94 — Change payment after the bill is saved

Fix a wrong payment option (for example Cash chosen but the customer paid by UPI) without editing the bill.

## Where
- **Billing → Change Payment** (in the bar under the item list): opens the last bill you made.
- **Sales → ⋯ menu of a bill → Change payment.**
- **Sales → bill details → Change payment.**

## How
1. **Choose the new payment:** Cash, UPI, Card, Credit, or Split.
   - With **Split**, type the amounts. They must add up to the bill total; the dialog shows what is left to assign.
2. **Reason:** it is filled with "Wrong payment option selected". Change it, or pick another quick reason.
3. Press **Save payment**.

## Who can change it
- **Admin:** any bill. If that day is already closed, a warning shows first, because the day's cash total changes.
- **Staff:** only today's bills, and only before Day Close. For older bills, ask the admin.

## Rules
- **Total:** the bill total, items and stock never change.
- **Credit:**
  - only for a bill with a customer (walk-in bills can't use Credit)
  - more credit than before is checked against the customer's credit limit
  - Credit → Cash/UPI/Card clears the customer's balance for that bill
- **Wallet:** recorded as UPI (same as at billing).
- **Bill date:** the payment keeps the bill's date, so the day report and Day Close of that day stay correct.
- **Accounts:** only the difference is posted in Finance; nothing is deleted.
- **Records:** every change is saved in the Audit Log (`sale_payment_changed`) with the old and new payment. The bill is marked as edited.

## Install
1. Supabase → SQL Editor: run `database/migrations/0049_sale_change_payment.sql`. It is safe to run more than once.
2. Run `database/diagnostics/verify_final_v94.sql`. Every row should be `true`; row 50 is the new check.
3. Upload `PALLIKKAL_PHARMACY_v94_hosting_upload.zip` to Hostinger `public_html` (extract, replace files). Press Ctrl + F5 on every device.

## Tests
- **Database:** 28/28 pass. Covers Cash → UPI, split, wallet, the credit rules, staff limits, a closed day, the bill-date rule, the ledger and the audit log.
- **Browser:** the new payment_change_flow passes 19/19. Billing, the screen-fit checks, sales, bill edit, day close, previous-day bills, returns, finance, settings, invoice view and reports all pass.

## 94.1 · Fix: editing a purchase bill said "fill batch no., expiry, …" even though the fields were filled
- **Cause:** the Expiry box in Edit purchase was a calendar date box. It stays empty until a full day/month/year is entered, so typing the expiry the usual way (06/28) left it empty.
- **Fix:** Expiry now works like the purchase entry form. Type MM/YY (06/28), MM/YYYY, DD/MM/YYYY or a full date; it is tidied to MM/YY and saved as the month's last day.
- **Messages:** the error now names exactly what is missing or wrong (for example "check expiry", or "expiry “13/28” (type MM/YY, e.g. 06/28)") and highlights that box in red.
- **New medicines:** adding a newly created medicine to the bill, or changing a line to one, works.
- **Install:** frontend only, no SQL. Upload the hosting zip and press Ctrl + F5.
