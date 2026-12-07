# Pallikkal Pharmacy · Version 95 — Faster billing entry, flexible search, Save as Hold fixed

## 1. Type the medicine in the bill itself, row after row
The search box above the bill is gone. The typing box is now the last row of the item list.
1. **Type the medicine** (name, brand or barcode). The list opens right under the row. Use ↑ ↓ to choose and press **Enter**.
2. **Quantity:** the medicine is added and the cursor jumps to its **Qty**. Type the quantity and press **Enter**.
3. **Next row:** the cursor goes back to the typing row, which is now the next row number. Type the next medicine, and so on.

Other keys:
- **Esc** in Qty goes back to the typing row.
- **F2** goes to the typing row from anywhere.
- **Same medicine again:** typing it again adds to the same row and puts the cursor on its Qty.

Layout:
- **Long bills:** the typing row stays visible at the bottom of the list.
- **Barcode scanners:** still work in the same box.
- **Top row:** Customer, Prescription, Add Notes and Scan Barcode now share the top row, which gives the list more height.

## 2. Flexible medicine search
Spaces, hyphens, dots and brackets are ignored, word order doesn't matter, and letters and numbers can be typed together or apart.
- **K-GLIM** is found by `K-GLIM`, `K - GLIM`, `K GLIM`, `KGLIM`, `GLIM` and `glim k`.
- **GLIMIPREX 2 mg** is found by `glimi 2`, `glim2` and `glimi 2mg`.
- **Also searched:** brand, generic name (for example `paracetamol`) and barcode.
- **Order of results:** best matches first. Names that start with what you typed come first.

Needs SQL `0050_billing_flexible_search.sql`. Without it, a simpler search still works: words in order, with anything between them.

## 3. Save as Hold fixed
- **Cause:** Save as Hold used the browser's own pop-up box to ask for a label. Browsers can switch those pop-ups off ("prevent this page from creating additional dialogs"). Once that happens, Save as Hold silently did nothing.
- **Fix:** Save as Hold now opens its own box inside the page. It shows the item count and total, and has an optional label (filled with the customer's name).
  - **Enter** saves.
  - **Esc** or **Cancel** keeps the bill.
- **F8** = Save as Hold.
- **Same fix elsewhere:** these now use in-page boxes too:
  - "Replace the current bill?" when resuming a held bill
  - "Delete this held bill?"
  - the prescription-file warning

## Install
1. Supabase → SQL Editor: run `database/migrations/0050_billing_flexible_search.sql`. It is safe to run more than once.
2. Run `database/diagnostics/verify_final_v95.sql`. Every row should be `true`; row 51 is new.
3. Upload `PALLIKKAL_PHARMACY_v95_hosting_upload.zip` to Hostinger `public_html` (extract, replace files). Press Ctrl + F5 on every device.

## Tests
- **Database:** 21/21 pass for the new search. The tests for 0040 to 0049 all pass too.
- **New billing_entry_flow:** 28/28 pass. It covers:
  - keyboard-only entry of 3 rows
  - the flexible search
  - Hold and Cancel, Resume and Delete
  - F8 and F9
  - no browser pop-ups used
- **Full browser test suite:** all 40 suites pass. The older tests were updated to the new Save as Hold box.
