# Pallikkal Pharmacy v99.16 (v99.15 + the Google Sheet test version's purchase integration)

## Run first
* Supabase: run `database/migrations/0060_end_of_day_report.sql` (End Of Day Report). Migration 0046 must already be applied (Google Sheets uses `purchase_edit_load`).
* Google Apps Script: replace the script in your sheet with `GOOGLE_APPS_SCRIPT_PURCHASE_SYNC.gs` (this folder), then
  Deploy ▸ Manage deployments ▸ ✎ Edit ▸ Version: **New version** ▸ Deploy (Execute as: Me · Anyone). The URL in
  `assets/js/google-sheets-config.js` is the one from your test version; change it only if Google gives a new one.
* Hard-refresh the browser (Ctrl+Shift+R).

## Google Sheets (taken unchanged from the test version)
* New posted bill → tab `PO No N`, written from the saved database record and confirmed by Apps Script before the app says "Google Sheets updated".
* Admin: **Purchases ▸ Sync Existing Bills** copies every numbered bill (repeat is safe, same tabs are overwritten).
* Small additions in this version: supplier GSTIN is read from the distributor list; writes go one at a time;
  after a bill is edited, paid or returned (admin) its tab is re-sent. A bill entered by staff is added when an admin presses Sync Existing Bills
  (staff cannot read `purchase_edit_load`). The extra `medicine_name` / `distributor_name` fields the test version added to the posting request were left out;
  the sheet is built from the database record, so they were not used.

## Everything else from v99.15 is unchanged
Sales / Purchase summaries follow the period filter · Expenses by Category period filter · Reports ▸ End Of Day Report.
