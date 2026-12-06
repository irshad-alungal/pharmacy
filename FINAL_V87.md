# Pallikkal Pharmacy · Version 87 (build 2026-12-06)

## 1. Admin can edit bills and returns
| What | Where | What can change |
|---|---|---|
| Sales bill | Sales → bill → **Edit bill** (or the row's ⋯ menu) | Medicines (add / remove / quantity / batch), price, discount %, GST %, bill discount, customer, Cash / UPI / Card split (the rest goes on credit), patient details |
| Purchase bill | Purchases → bill → **Edit bill** (or ⋯) | Distributor (only if nothing is paid yet), supplier invoice no., dates, lines (add / remove / qty / free / rate / discount / GST / MRP / batch no. / expiry), bill discount, freight, round off |
| Sales return | Returns → return → **Edit / delete return** | Quantity per medicine, back-to-stock or damaged, Cash / UPI, refund or exchange, reason; or delete the whole return |
| Purchase return | Returns → Purchase returns → **Edit / delete return** | Quantity per medicine, reason; or delete the whole return |

- **Who:** Admin only (owner and administrators). Staff don't see the buttons, and the server refuses them too.
- **Reason:** every edit needs a written reason. The bill before and after the edit is saved in the Audit Log.
- **Numbers:** the bill or return keeps its number and date.
- **Stock, cost and accounts:** these are corrected automatically, in the same moment as the edit:
  - stock goes back or out of the exact batches;
  - FIFO cost layers follow the stock;
  - payments and customer dues are updated;
  - the distributor balance is updated;
  - the finance ledger is never changed — only the difference is added as a new "edit" entry, so the history stays complete.
- **Safety rules:**
  - A bill that has a return must have its return edited or deleted first.
  - A purchase quantity cannot go below what is already sold, and a line with sold stock cannot be removed.
  - Returned stock that has already been sold again cannot be taken back out of a sales return.
  - A purchase total cannot go below the amount already paid or the notes made against the bill.
  - If the bill's day is already closed, the edit dialog warns that cash changes will show in that day's closing.

## 2. "Developed by Irshad Alungal"
The credit, linked to https://irshad-alungal.github.io/, appears in the footer of every page:
- the home page;
- all software pages;
- the login pages and the change-password page;
- the public invoice page;
- the delivery app.

## 3. Home page
- **Store:** shown as **Pallikkal Pharmacy**; the heading reads "Visit Our Stores in **Pallikkal Bazar**".
- **Family store:** "Sister store" → **Family store**, named **Lukmania Aryavaidyasala**, with its own map link.
- **Map buttons:**
  - Pallikkal Pharmacy: https://maps.app.goo.gl/jQfMXKdtdnm1rWz57
  - Lukmania Aryavaidyasala: https://maps.app.goo.gl/tzxs5dScUr3shd3v9
- **Hours:** **8:30 AM – 10:00 PM, every day**. The Open / Closed badge follows these hours.
- **Parking:** "Two-wheeler and car parking available (limited spaces)".
- **Footer:** Instagram **@pallikkalpharmacy** with its icon, plus Instagram and Email icons in the social row.

The bills still print the pharmacy name saved in Settings → Pharmacy details. If it still says "Pallikkal Medicals", change it there.

## Deploy
1. Supabase → SQL Editor: run `0043_admin_bill_edits.sql`, then `0044_home_page_v87.sql` (run 0041 and 0042 first if they are not run yet).
2. Run `database/diagnostics/verify_final_v87.sql`. Every row should show `true` (rows 42–45 are new).
3. Hostinger → `public_html`: upload the contents of the hosting zip and replace all files.
