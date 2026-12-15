# Version 99.0: Clock, sales by time of day, Excel fill-in, bulk photos, A4 labels

**No new SQL.** Everything uses tables and functions that already exist; migrations up to 0051 must be run, as before.
Upload the hosting zip. Open browsers update themselves.

## 1 · Date and time in the top bar
- The top bar now shows a live date and time, next to the 🔔 notifications. Example: `Wed 09 Dec 2026` / `09:17:34 PM`.
  - It shows India time on a 12-hour clock (AM/PM) and updates every second.
- It appears on every page after sign-in: Dashboard, Billing, Medicines, Sales, Purchases and all the others.
- It does not appear on the public pages (home page, login pages).
- On phones the bar is dark blue, so the clock is white. On very small phones only the time is shown.

## 2 · Sales by Time of Day (Dashboard and Sales page)
- **What it shows:** the sales amount, the date and the time of day in one chart.
  - It starts with the **last 10 days**.
  - The x-axis is the time of day and the y-axis is the sales amount (₹).
  - Each day is its own coloured line. The **thick dashed line** is the average of the days that had sales.
  - The busiest time is shaded green.
- **Summary tiles above the chart:**
  - busiest time on average, and its share of a day's sales;
  - quietest time;
  - best single time slot (date and hour);
  - best day;
  - totals (₹, number of bills, average bill).
- **Filters:**
  - period: last 7, 10, 15 or 30 days, this month, last month, or custom dates;
  - time step: 1 hour, 30 minutes or 2 hours;
  - sales amount or number of bills;
  - all days, Monday–Saturday, or Sundays only;
  - shop hours or the full day.

  The filters you choose are remembered (separately on Dashboard and Sales).
- **Using the chart:**
  - Hover over a time to see every day's figure and the average.
  - Click a date in the list beside the chart to hide or show that line.
  - Days with no sales are listed but have no line.
- **Heat-map view:** dates against hours; the darker the green, the more sales. It is best for 30 days.
- **Data used:** final sales bills only (cancelled bills are not counted), in India time.

## 3 · Medicine Excel upload fills the empty details of existing medicines
- **Where:** Medicines → Import → Upload Excel file (the same template as before).
- **A new medicine name** is added as before.
- **A name that already exists** fills only the details that are **empty** in the saved medicine:
  - strength, dosage form, brand, generic name, ingredients, composition;
  - barcode (only if no other medicine uses it), rack / shelf, manufacturer, category.
- **Saved details are never overwritten.** Prices, GST, discount, minimum stock, doctor sheet and active are never changed from the Excel file; use Edit or Bulk Update for those.
- **The report after the upload lists:**
  - each medicine that was filled, with the fields filled;
  - how many were already complete;
  - anything that could not be filled, such as a barcode already used by another medicine.

  Uploading the same file again changes nothing.

## 4 · Bulk update of medicine photos
- **Where:** Medicines → Import → **Bulk update photos**.
- **Template (optional):**
  - **⬇ Template — all medicines** or **⬇ Only medicines without photos** downloads an Excel file.
  - It lists each medicine's ID, name, strength, dosage form, barcode and number of photos now.
  - Fill in **Photo file name(s)**, using a comma for several photos. **Main photo** and **Replace old photos** can also be set per row.
- **Photos:**
  - Choose many photos at once, a whole **folder**, or a **ZIP** file, or drop them on the window.
  - Without a template, each photo is matched by its file name: medicine name (with or without strength, e.g. `Dolo 650.jpg`), barcode (`8901234567890.png`), SKU or Medicine ID.
  - `Dolo 650-2.jpg`, `_back` or `(2)` mean a second photo of the same medicine.
- **Preview:** shows each medicine with its new photos (thumbnails), how many photos it has now, and Add / Replace.
  - A photo that matched nothing gets a box where you type and pick the medicine.
- **Options:**
  - Add to the existing photos, or replace them.
  - The new photo becomes the main photo.
  - Square: crop the centre, or keep the whole photo with a white border.
- **Upload:**
  - Photos are saved like single uploads (square 1200 × 1200 JPG) through the same secure functions, with at most 8 photos per medicine.
  - A progress bar runs, each medicine shows ✓ when done, and a summary lists any problems.
- **Who can use it:** the same roles that can manage medicine photos.

## 5 · Medicine labels on A4 (PDF and Word)
- **Where:** Medicines → **Labels (A4)**.
- **The default follows your sample (LEBAL_MODEL.docx):**
  - A4 with 6 mm margins and 2 × 7 labels of 100 × 40 mm;
  - the medicine name only, **in bold capitals, centred, 28 pt**. Long names get a little smaller; very long names use two lines.
- **Doctor-sheet medicines get a coloured label with white text.** The default is the sample's red (#EE0000), and the colour can be changed.
- **Filters:**
  - **Dosage form** (tick one or more; counts are shown);
  - all medicines, only doctor-sheet medicines, or only medicines without a doctor sheet;
  - active only, or active and inactive;
  - name contains…;
  - only the medicines ticked in the list.
- **Other sizes:** 2 × 8, 3 × 8, 3 × 10, 4 × 12 and 5 × 13 per page.
- **Other options:**
  - text size;
  - capitals on or off;
  - add the strength when it is not in the name;
  - order: A → Z, by dosage form, or doctor-sheet first;
  - start each dosage form on a new page;
  - copies of each label;
  - lines: a border round the sheet (as in the sample), cut lines round every label, or none.
- **Live preview:** the first 3 pages, with the number of labels and pages.
- **Downloads and printing:**
  - **⬇ PDF** gives an A4 PDF.
  - **⬇ Word (.docx)** gives a Word file built like your sample: one table with fixed 40 mm rows, red shading with white text for doctor-sheet labels, and the same margins. It can be opened and edited in Word.
  - **🖨 Print** prints directly. Choose A4, margins "None", scale 100%, and tick "Background graphics" so the red labels print.
- Your choices are remembered for next time.

## Files
- **New:**
  - `assets/js/sales-time-chart.js`
  - `assets/js/medicine-photos-bulk.js`
  - `assets/js/medicine-labels.js`
- **Changed:**
  - `assets/js/brand-shell.js` (clock)
  - `assets/js/dashboard.js` and `assets/js/sales.js` (chart)
  - `assets/js/medicines.js` (Excel fill-in, photos and labels buttons)
  - `assets/css/dashboard.css` and `assets/css/sales-pos.css`
- **Tests:**
  - New: `tests/e2e/v99_flow.py` (61 checks).
  - The checks cover:
    - the clock;
    - the chart totals against the database, and every filter;
    - the Excel fill-in, including that saved details are not overwritten;
    - bulk photos from name, barcode, template, ZIP and manual choice;
    - the PDF and Word labels, with the Word files opened and counted page by page in LibreOffice.
  - JSZip vendor copy added for offline tests.

---

# Version 99.1 — Medicine sales by date range (fast movers)

**SQL to run once:** `database/migrations/0052_medicine_sales_movement.sql`. It is read-only and safe to run again. It adds the function `sales_medicine_movement` and one index.

## Where
**Sales → Top Selling Medicines** → **View All**, or the button **Medicine sales by date range · fast movers**. Administrators only, like the other sales totals.

## What it does
- **Dates**
  - Choose **From** and **To**, or a quick period: Today, Last 7 days, Last 30 days, This month, Last month, Last 90 days, This year.
- **Medicines listed**
  - Every medicine sold in that period is listed, with no top-100 limit.
  - **Default order: quantity sold, highest first.** This puts the fastest-moving medicine at the top.
- **What each row shows**

  | Column | Details |
  |---|---|
  | Rank | Gold, silver and bronze for the top 3 |
  | ABC class | A = medicines making the first 80 % of sales, B = next 15 %, C = the rest |
  | Name | With dosage form, brand, category and an Rx tag |
  | Qty sold | Returns deducted; shows "10 − 2 ret." and units sold per day |
  | Bills | Plus the number of days it sold |
  | Sales amount | After item and bill discounts, incl. GST. Shows its share of total sales (with a bar) and ▲ / ▼ % compared with the period before |
  | Est. profit | From the real batch cost, with margin % |
  | Stock now | Sellable stock, with next expiry |
  | Days left | Sellable stock ÷ sold per day. Red ≤ 7 days, amber ≤ 15 days, "Out of stock". Includes a suggested order quantity for 15, 30, 45 or 60 days |
  | Last sold | Plus the first sale in the period |

- **Sorting**
  - By **sales amount** (highest revenue first), quantity, profit, bills, sold per day, days of stock left, growth vs before, stock now, last sold, or name.
  - Clicking a column heading sorts by it; click again to reverse.
- **Filters**
  - Search, dosage form and category.
  - **Show**: medicines sold, **fast movers to reorder** (stock ≤ 15 days), **not sold but in stock** (slow / dead stock, with the last date ever sold), or all.
- **Summary tiles**
  - Medicines sold, units sold, sales amount, estimated profit and margin.
  - "80 % of sales from N medicines".
  - The number of fast movers to reorder, and the fastest medicine.
- **Downloads**
  - ⬇ **Excel** and ⬇ **PDF** of the list as shown, with totals.
- **Bills for a medicine**
  - Click a medicine name to open the sales list showing the bills with it in that period.
- **Saved choices**
  - Sort, compare and order-cover days are remembered.

## Files
- New: `assets/js/medicine-movement.js`, `database/migrations/0052_medicine_sales_movement.sql`
- Changed: `assets/js/sales.js`, `assets/css/sales-pos.css`
- Tests: `tests/e2e/medicine_movement_flow.py` (29 checks). The checks cover:
  - the numbers against the database: returns, bill-discount share, cost, sellable stock;
  - staff are refused;
  - sorting, filters, compare, dead stock;
  - Excel and PDF downloads;
  - "show bills";
  - no sideways scrolling.

## Check after running the SQL
```sql
select count(*) from pg_proc where proname = 'sales_medicine_movement';   -- 1
```

## v99.2 — Photo folder upload, labels of any size

**No new SQL.** (Migration 0052 from v99.1 must already be run.)

### Upload medicine photos from the laptop
- Medicines → **Upload Photos** (also in Import menu). Choose the folder (sub-folders are read), several photos, or a ZIP — or drag the folder onto the window.
- Each photo is matched to a medicine from its file name: name, name + strength, barcode, SKU or ID. Words like TAB, CAP, SYRUP, STRIP, FRONT, BACK, (2) and IMG are ignored, so `DOLO-650 TAB.jpeg` → Dolo 650.
- Close matches are shown in yellow to check; photos with no match get suggestions — one click to assign, or Skip. ✕ removes a photo from a medicine.
- Add or replace old photos, set the new one as main, square crop or fit. Three medicines upload at a time. HEIC (iPhone) files are skipped with a tip.
- The Excel list method is still there under "Use an Excel list instead".

### Labels (A4)
- Type **Width** and **Height** in mm (or pick a preset). Columns, rows, font size and margins are worked out automatically and centred on A4, e.g. 80 × 30 mm → 2 × 9 = 18 per sheet.
- Every label has one thin border; labels side by side share a single line (no double lines) — in preview, PDF, Word and print.
- Limits: 15 × 8 mm up to 200 × 287 mm.

## v99.3 — Admin can skip the opening balance

**No new SQL.**
- The "Today's Opening Balance" prompt now shows **Skip for now (Admin)** — only for Admin and Super Admin accounts (checked with `my_role`, on any login page).
- Skipping saves nothing. The first staff login of the day is still asked to enter the cash, exactly as before. Once it is entered, nobody is asked again that day.
- Staff accounts never see the Skip button.
- Test: `tests/e2e/opening_skip_flow.py`.

## v99.4 — Instant medicine search in Billing

**SQL to run: `database/migrations/0053_billing_local_catalog.sql`** (after 0052). Billing still works without it — it just searches online as before.

- Billing keeps a copy of the branch's medicines and batch stock on the billing computer (browser storage, IndexedDB). Searching it takes about 5–15 ms instead of 3–5 database trips per letter typed.
- The copy updates itself every 20 seconds, when the tab comes back, and right after each bill, downloading only what changed (`billing_catalog(p_since)`; `updated_at` + triggers on `medicines` and `medicine_batches`). A full refresh happens every 6 hours.
- Supabase stays the only real database. Adding a medicine still reserves stock on the server (FEFO), so a stock figure a few seconds old can't oversell.
- If the copy finds nothing (for example, a medicine added seconds ago), Billing also asks the server.
- A green "Instant" badge in the search box shows it's on; hover for the medicine count and last update time.
- Test: `tests/e2e/billing_local_flow.py` (33 checks: same results and order as the online search, no database calls while typing, stock, batches, updates, saved copy, no-0053 fallback).

## v99.5 — Sync on each billing computer (download & push)

**SQL to run: `database/migrations/0054_billing_push_once.sql`** (after 0053).

Open it from the badge in the Billing search box ("Instant" / "⬆ 2 waiting"), or as an admin from **Settings → This Computer · Sync**. Each laptop has its own settings.

**Download (medicine list on this computer)**
- "Download changes automatically" on/off, every 20 s / 1 min / 5 min.
- **Download now (refresh copy)** makes a full fresh copy; **Clear copy** removes it.
- Shows medicines, batches in stock, size and last download time.

**Push (bills to upload)**
- Bills are still saved straight to the database. If the internet drops while saving, the bill is kept on the laptop (stock stays reserved for it) and the screen is ready for the next customer.
- "Push automatically when the internet is back" on/off, plus a **Push now** button.
- Each bill is saved once even if it is pushed twice: `sales_invoices.cart_token` (unique) + `finalize_sale_push`. Billing now uses this for every bill.
- A bill the database refuses (e.g. the stock is gone) shows "Needs attention" with the reason. **To Hold Bills** puts it in Hold Bills, where Resume re-allocates the stock. Only admins can delete a waiting bill.
- A bill made before midnight and pushed after it keeps its own date (stamped "Saved offline…", at most 24 hours, not a closed day).
- Uploaded bills stay in the list for a day with a **Print** link.

**Not included:** adding medicines to a bill while the internet is off. The stock check and reservation happen on the server.

Tests: `tests/e2e/billing_push_flow.py` (37 checks).

## v99.6 — Automatic copy of the database to a folder on each computer

**SQL to run: `database/migrations/0055_folder_copy.sql`** (after 0054).

Settings → **This Computer · Sync** (admins), or the sync badge in the Billing search box → **Full copy of the database in a folder**.

- **Choose folder** once on each computer (for example `Documents\Pharmacy Data`). The first full copy starts at once.
- After that it runs by itself on whatever page is open. Every 15 / 30 / 60 / 180 min (30 by default) only the changed rows are downloaded. A full copy runs daily / weekly / monthly (weekly by default), which also removes deleted rows.
- Buttons: **Copy changes now**, **Full copy now**, **Change folder**, **Stop using this folder**. The panel shows rows copied, last copy, last full copy and any error.
- Folder: `PALLIKKAL_PHARMACY_DATA/` with `README.txt`, `manifest.json` (tables, row counts, copy times) and `tables/<table>/part-001.json …` (JSON arrays of the database rows).
- **Who copies what:** Admin / Super Admin logins copy every table. Billing staff logins copy billing data only (medicines, stock, customers, sales, returns, receipts, held bills, cash opening/closing), and only after an Admin ticks "Allow billing staff logins to make the folder copy".
- Works in Chrome, Edge and desktop apps built on them. After the app restarts, Chrome may ask once for folder permission: a bar at the bottom shows **Allow** ("Later" hides it for an hour).
- How changes are found: `updated_at` + trigger `fc_touch_updated_at` on every branch table (added without a default, so it's instant even on big tables). RPCs: `folder_copy_policy`, `folder_copy_policy_save`, `folder_copy_manifest`, `folder_copy_rows` (pages of 2,000 rows).
- Test: `tests/e2e/folder_copy_flow.py` (27 checks).

## v99.7 — Profit & margin panel in Billing

**SQL to run: `database/migrations/0056_billing_profit_panel.sql`** (after 0055).

- New card under **Generate Bill** (Admin / Super Admin only; staff never see it and costs are never sent to them).
- **Current medicine** (the one added last, or the row you click into): Rate/unit (purchase cost incl. GST, from its batch's purchase bill or initial stock), MRP/unit, Profit (amount − units × rate, with per-unit profit), Margin (profit ÷ amount). The selling price after discount is shown when it differs from MRP.
- **Whole bill:** bill cost, total profit and total margin, after the bill discount.
- A medicine whose batch has no purchase rate says so and is left out of the totals.
- **Hide** blurs the figures when a customer can see the screen (remembered on that computer).
- On 1366 × 768 screens the card is compact and shows the bill totals in its title row.
- Test: `tests/e2e/billing_profit_flow.py` (27 checks).

## v99.8 — Profit in the "All Bills for the Day" A4 PDF

**SQL to run: `database/migrations/0057_day_bills_profit.sql`** (after 0056).

- All Bills for the Day → **Download PDF (A4)** has a new tick box, **Profit in PDF** (Admin / Super Admin only, ticked by default).
  - Full bills: "Profit Rs. x (y%)" on each bill, next to the payment line.
  - Short list: a "Profit (Rs.)" column.
  - Day summary: Sales without GST, Cost of medicines sold (FIFO), **TOTAL PROFIT** and **MARGIN**. If the day summary is unticked, a short profit summary is still added.
- Profit is never on printed bills, the thermal print or the preview, and never for staff (the database refuses `day_bills_profit` for them).
- **Basis, same as Reports and Finance (P&L):** profit = sales without GST (after item and bill discounts) − FIFO cost of the units sold (recorded at the sale). Margin = profit ÷ sales without GST. Returns made later are not deducted here.
- **Billing profit panel (v99.7) changed to the same basis:** rate = FIFO cost per unit excl. GST; profit = sale excl. GST − cost. Margin % is the same as before; the rupee profit is now lower by the GST part, so the panel, the PDF and Reports show the same figure.
- Test: `tests/e2e/day_profit_pdf_flow.py` (22 checks; includes a match against the Reports medicine-wise profit).

## v99.9 — Daily Sales & Expense Report, cash deposits, label filters, responsive fixes

**SQL to run: `database/migrations/0058_daily_sales_expense_report.sql`** (after 0057).

### Daily Sales & Expense Report (Reports → **Daily Report**, Quick Reports, or Billing → Close Day → 📊 Daily Report)
- **1 Daily sales** — Cash, UPI (incl. wallet), Card, Credit, total (bills).
- **2 Daily expenses** — Staff / Other Payments, Tea / Food, Transport, Shop Expenses, Other Expenses, total (posted expenses of the day).
- **3 Cash details** — Opening cash (first login), Cash received (cash sales + credit received in cash + cash added), Cash expenses (cash expenses + paid to distributors + cash refunds + credit notes), Cash deposited / withdrawn, Closing cash in hand (counted at Close Day, or expected).
- **4 Additional details** — Medicine purchase today, Customer credit given / received, Returns / refunds.
- **5 Daily summary** — Total sales, Total expenses, Net cash balance (closing cash in hand).
- **Remarks** and **Report prepared by** — saved per day.
- **Download PDF** (A4, page 1 = the report; page 2 = the expenses of the day and the cash entries) or **Print**. Previous / next day, Today.

### Where the values are collected
- **Expense report lines** — each expense category belongs to one of the five lines. Set it in Expenses → Manage categories (new "Report line" column) or in the report ("Report lines"). Until it's set, it's guessed from the name. "Add the 5 report categories" creates the five standard categories. The expense form groups categories by report line.
- **Cash deposited / withdrawn** — new entry at Billing → Close Day (staff: today; admin: any day in the last 60 days) and in the report: Deposited to bank, Taken by owner, Cash added from bank, Cash added by owner. Posted to the ledger, counted in Day Close expected cash and the Finance cash book. Admin can cancel an entry with a reason (the journal is reversed).

### Medicine labels (A4) — all medicines, better filters
- Two tabs: **1 · Medicines** and **2 · Size & look**.
- Quick choice: All medicines · Added recently · Doctor-sheet only · Pick by hand.
- Search by name, brand, generic, barcode or shelf. Dosage-form chips. Category, Brand / company, Shelf / rack, Stock (in / low / out), Doctor sheet, Status (active / inactive / both), Added (7 / 30 / 90 / 365 days), ticked in the list.
- Active filters shown as chips (× to remove), **Reset all filters**, and a **review list** of the medicines on the sheet: untick to leave one out, or tick each one in "Pick by hand". New order: by shelf / rack. Filters are remembered.

### Responsive fixes
- KPI numbers shrink to fit their card (e.g. ₹1,01,000 at 1366 px); KPI notes wrap.
- Finance / Returns tabs wrap inside their cells on phones instead of being cut.
- Finance transactions at 1024–1500 px: Status and Actions visible (Payment Method moves to the details).
- Charts with no data no longer show repeated ₹0 / ₹1 axis labels.
- Customers chart tooltip stays inside the chart.

Tests: `daily_report_flow.py` (41), `labels_filter_flow.py` (29); `v99_flow.py` updated for the label tabs.

## v99.10 — Medicine labels (A4): names always shown
**No new SQL.** Files: `assets/js/medicine-labels.js`, `assets/js/medicines.js`, `version.json`.
- The Labels (A4) sheet showed "0 label(s)" and "No medicines match these filters". It now reads the medicine list at the moment you click, and if the list is empty it reloads the medicines first ("Loading medicines…") before opening.
- If nothing can be loaded, it says so and asks you to refresh, instead of opening an empty sheet.
- A medicine with a blank name now gets a label from its brand / generic name instead of being left out.

### v99.10 — Instant loading on every page
**No new SQL.** New file `assets/js/instant-cache.js`; one-line change at the start of Dashboard, Medicines, Sales, Inventory, Distributors, Customers, Purchases, Returns, Finance, Expenses, Reports, Staff and Documents.
- A page now opens from the copy of its last visit saved on this computer, then refreshes itself in the background and redraws only if something changed.
- Only reads are saved (table SELECTs plus database functions that are read-only). Saving bills, payments, stock changes etc. is never cached or delayed.
- Saved reads belong to the signed-in person and branch, expire after 24 hours, and are wiped on sign-out and by Settings → This Computer · Sync → clear copy.
- If the browser blocks storage, pages work exactly as before.
