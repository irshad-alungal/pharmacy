# Pallikkal Pharmacy · Version 96

## 1. Billing → MRP Search
The new **MRP Search** button sits next to **Clear Cart** and **Save as Hold** (shortcut **F6**). It opens a pop-up.

1. **Type the MRP** and press Enter or **Find**. Every medicine with that MRP is listed:
   - the MRP printed on the strip / pack: ₹2,250 finds a pack of 15 sold at ₹150 per unit
   - the MRP of one unit
   - the MRP saved on the medicine
2. **Search in the list** narrows it down by name, brand, generic name or batch. Enter adds the first one.
3. **What each row shows:** the matching batches (batch · expiry · stock) and the stock now. Medicines with no sellable stock are listed but cannot be added.
4. **Add to Billing** puts the medicine in the bill and closes the pop-up. The cursor goes to its Qty.
5. **Close** (or **×**, or **Esc**) closes it without adding anything.

## 2. Billing → purchase details on each row (eye icon)
Every row has an eye icon between the **Amount** and the **remove** icon. It opens a pop-up with every purchase entry and initial-stock entry of that medicine.

**The order:**
- The batch in the bill comes first, marked **In this bill**.
- All other entries follow, latest first.

**The table:** it fits the window, with no sideways scrolling. The columns are:
- **Distributor · bill no. · PO No. · date · row no.** (the row where the medicine appears on that purchase bill)
- **Batch:** expiry and stock now
- **Qty:** packs × pack size, free qty, and the units received
- **Rate per pack and the discount** (₹ and %)
- **GST %**
- **Cost per unit:** line amount after the discount ÷ all units received, free units included; also shown with GST
- **MRP:** per unit and per pack
- **Margin:** (MRP − cost incl. GST) ÷ MRP. This is the highest discount that still covers the cost, which helps decide the discount for preferred customers.
- **Open:** opens that purchase bill (or the initial stock) in a new tab.

**Summary at the top:**
- stock now
- MRP
- cost per unit including GST
- margin, for the billed batch

**Staff** see the distributor, bill, date, row, batch, qty, GST and MRP. Rates, discounts, costs, margins and the Open button are for Admin only, the same rule as the Purchases page.

## 3. Initial stock: Excel export and bulk update
Find it in Inventory → Initial Stock.

- **↓ Export initial stock (Excel).** Every row with:
  - a **Row ID**
  - the template columns: Item Name, Distributor, Batch, Pack, Qty, Exp, Srate, Prate, Urate, GST %
  - Net Amount
  - **Sold / used (units)**, **Stock now (units)** and **Lowest Qty allowed**
  - an empty **Remove** column
  - a second sheet, **How to update**

  Export again at any time to get the current figures after your changes.
- **↑ Bulk update from Excel:**
  1. Change the exported sheet and upload it.
  2. **Matching:** rows are matched by Row ID (or medicine + batch). Rows you did not change stay as they are.
  3. **New and removed rows:** a line with no Row ID is a new batch. "Yes" in **Remove** removes a row (only rows with nothing sold).
  4. **Preview before saving:** a table shows every change (for example "Qty 200 → 150"), new row and removal. Problems are listed with their Excel row number. Nothing is saved while there is a problem. Enter a reason and press **Apply**.
- **The stock rule:** the only stock error is a new **Qty less than what is already sold / used** from that batch. Rates, expiry, batch no., pack and GST can always change.
- **Edit initial stock screen:**
  - **Sold shown:** it shows "N sold" under the qty of rows that already have sales.
  - **Faster saving:** it now saves only the rows you changed, which is quicker for large lists.
- **Records:** every update is in the Audit Log ("source: excel" or "edit").

## 4. Latest entered first
- **Purchases:** the bill entered last is at the top. Orders and drafts are sorted by when they were made / saved.
- **Debit / Credit Notes:** the note entered last is first.
- **Returns (choose the purchase bill to return):** the newest bill is first.
- **Already newest first:** sales returns, purchase returns and sales.

## 5. Medicines page: ⋯ menu no longer hidden
The ⋯ menu now floats above the page next to its button. It opens upward when there is no room below, so the table frame can't hide it. The same fix applies to the ⋯ menus on Purchases, Sales, Customers, Distributors, Inventory, Returns, Expenses and Finance.

## Install
1. Supabase → SQL Editor: run `database/migrations/0051_mrp_search_purchase_history_stock_bulk.sql`. It is safe to run more than once.
2. Run `database/diagnostics/verify_final_v96.sql`. Every row should be `true`; row 52 is new.
3. Upload `PALLIKKAL_PHARMACY_v96_hosting_upload.zip` to Hostinger `public_html` (extract, replace files). Press Ctrl + F5 on every device.

## Tests
- **Database:** 39/39 checks for 0051 pass (MRP search, purchase history, bulk update). The tests for 0040 to 0050 all pass too.
- **Browser, new tests:**
  - mrp_history_flow: 34/34 pass
  - initial_stock_bulk_flow: 22/22 pass, uploading real Excel files
- **Full browser test suite:** all 41 suites pass. Three older tests had date and rounding problems around midnight; they were fixed and re-run.

## 96.1 · Fix: the site kept showing the old version after uploading
- **Cause:** the server had the new files, but browsers (and the installed app window) kept using their saved copies of the old JavaScript / CSS.
- **`.htaccess` (new):** browsers now check with the server on every visit for pages, scripts and styles. When nothing changed it is a quick "not changed" answer. Images are still kept for a week.
- **Every page:** compares its files with `version.json` on the server. If a device still runs older files, it fetches the new ones and reloads once by itself. If you are already working, a "New version is ready — Reload" message shows instead.
- **Install:** upload the hosting zip. It now contains `.htaccess`. In Hostinger File Manager, turn on "Show hidden files" to see it. If you already have a `.htaccess` with your own rules, add these lines to it instead of replacing it.
