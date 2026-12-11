# Version 97.0 — Purchase bill bulk update from Excel

## What's new
In **Purchases → open a bill → Edit**, above the medicine lines:

- **Export lines to Excel** downloads the bill's lines. There is one row per line, with these columns:
  - Line ID, Row, Medicine, Batch, Expiry (MM/YY)
  - Pack, Qty, Free, Rate / pack, Discount (₹ or %), GST %, MRP / pack, HSN
  - Read-only columns: Net, Sold units, Lowest Qty
  - Remove

  A second sheet, "How to update", explains the columns.
- **Bulk update from Excel**: upload the edited sheet.
  - **Rows are matched by Line ID.** If the Line ID is empty, they are matched by medicine + batch.
  - **Change** any value in a row.
  - **Add a row** for a new line. The medicine must already exist in Medicines.
  - **Remove a line** by typing **Yes** in Remove.
  - **A preview shows every change as old → new**, and lists new and removed lines.
  - **Problems block the upload.** Nothing is applied until they are fixed in the sheet. Problems are:
    - a line with sold stock is removed;
    - the pack size of a line with sold stock is changed;
    - a qty is set below the units already sold;
    - an expiry or number is not valid;
    - a medicine is unknown.
  - **"Put N change(s) into the form"** fills the edit form and highlights the changed lines. Nothing is saved yet.
  - **Check the bill, then press Save changes.** The normal purchase edit runs: stock, cost layers, distributor ledger and audit log are all updated as for a manual edit.

## Database
No new SQL. It uses `purchase_edit` and `edit_medicine_search`, which come from migrations 0043/0046 (already run).

## Tests
- New: `tests/e2e/purchase_excel_flow.py` (16 checks). It covers export, problem detection, the preview, apply, save, and the stock that results.
