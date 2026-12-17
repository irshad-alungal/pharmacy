# Pallikkal Pharmacy v99.15

## Run first
Supabase → SQL Editor → run `database/migrations/0060_end_of_day_report.sql` (after 0059). Safe to run twice.
Only the End Of Day Report needs it. Items 1–4 need no database change.

## What changed
1. **Sales** – *Sales Summary* and *Payment Methods* no longer say "(This Month)". They follow the same period bar / Filter as the sales list
   (Today, Yesterday, This Week, Last 7/30 Days, This Month, Last Month, This Year, All Time, Custom). Clicking a tile or a payment method opens the list for that same period.
2. **Purchases** – *Purchase Summary* follows the period bar / period list (incl. custom dates). "(This Month)" removed.
3. **Expenses** – *Expenses by Category* has its own period: Today · This Week · This Month · This Year · All Time · Custom date (pick two dates, press Apply).
   Clicking a category opens the expense list for that same period.
4. **Google Sheet** – see `integrations/google-sheet/README.md`. Paste `Code.gs` into the sheet's Apps Script, publish as Web app,
   put the URL and secret word in `assets/js/sheet-config.js`. After that each posted bill creates/rewrites the tab "PO No <n>"
   (also after edit, payment and purchase return). Purchases → *Google Sheet* button sends older bills once.
5. **Reports → End Of Day Report** – From / To / Cashier / Payment Mode / Report Type (Summary · Detail · Invoice · POS Sale Return),
   report on screen, Export (Excel), PDF, Print. Columns follow your sample: Gross Sale, Disc, Net, Cash, Card, Credit, Cost, Margin, Margin %, GST (instead of VAT), Net-GST;
   UPI is added as a column; Credit Received is shown at the end. Cost and Margin are for Admin only.

## Not included (your sample had them, this software has no such data)
Insurance columns, Card type / Card no. (the database stores only the payment method), Member ID / Rx No.

## New / changed files
`assets/js/eod-report.js` (new) · `assets/js/sheet-sync.js`, `assets/js/sheet-config.js` (new) · `integrations/google-sheet/` (new) ·
`database/migrations/0060_end_of_day_report.sql` (new) · `sales.js`, `purchases.js`, `expenses.js`, `reports.js`, `assets/css/expenses-pos.css`, `version.json` (changed).
