# Pallikkal Pharmacy · Version 90

## Every detail of a posted purchase bill can be edited (Admin)
Purchases → bill → **Edit bill**.

Everything asked for when the purchase was added can be changed:
- **Bill:** distributor, supplier invoice no., invoice date, payment terms, due date, supplier order ref., order date,
  net amount on bill (cross-checked against the calculated total), notes.
- **Medicines:**
  - change the medicine, add or remove lines;
  - batch no., expiry, pack, qty, free qty, rate, discount (₹ or %, e.g. `5%`), GST %, MRP, HSN.
- **Totals:** bill discount, freight / other, round off.
- **Payments:** edit the amount, Cash / UPI and reference of any payment for the bill; remove one or add more.
  A changed or removed payment is *reversed* in Finance (never deleted), and the new one is recorded.
- **Bill copy:** add more PDF / image files.

**Rules that keep stock and accounts right:**
- If stock from a line is already sold, its medicine and pack can't change and it can't be removed. Its quantity can't go below what is sold.
  Rate, GST, MRP, expiry and its own batch number can still change.
- A new batch number that is used by other bills moves this line's stock to that batch. This needs the stock to be unsold.
- Expiry on a batch shared with other bills follows the 0045 rule: same month → no change; other month → the bill's expiry is used and audited.
- Changing the distributor moves the bill's payments to the new distributor. Only debit / credit notes on the bill block a distributor change.
- Payments can't add up to more than the new total. A bill with a purchase return must have its return edited or deleted first.
- A reason is required, the purchase number stays the same, and the bill before and after the edit goes to the Audit Log.

## Deploy
1. Supabase → SQL Editor: run `0046_purchase_edit_everything.sql`. Run 0043, 0044 and 0045 first if they are not run yet.
2. Run `database/diagnostics/verify_final_v90.sql`. Every row should show `true` (rows 46–47 are new).
3. Hostinger → `public_html`: upload the contents of the hosting zip and replace all files.
