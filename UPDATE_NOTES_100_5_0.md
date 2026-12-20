# Pallikkal Pharmacy 100.5.0

Built on 100.4.1 (purchase batch suggestions). Run **database/migrations/0061_same_batch_expiry_reapply.sql** once (Supabase SQL Editor).

## What is new
* **Page options** on every page - user menu (top right) -> *Page options*, right-click -> *Page options*, or **Alt+O**:
  auto-refresh this page every 1 / 2 / 5 / 10 / 15 minutes (waits while you type or a pop-up is open), sign out when the computer is idle
  (10-60 minutes, 60-second warning first), and a **no-internet banner** on every page. Everything is off by default and kept on that computer only.
* **Purchase batch suggestions hardened** (feature from 100.4.1):
  - Tab never picks a batch silently (it used to pick the first one and overwrite what you typed). Enter or a click picks.
  - "Differs from saved batch" notes compared MRP / discount against the wrong field, so MRP always looked different - fixed.
  - Cancelled purchase bills no longer feed suggestions or notes.
  - A batch number typed or imported on a line that already has values no longer overwrites them (blank lines are still auto-filled when you leave the Batch box).
  - Rate / discount are never filled or compared for a user who cannot see purchase costs.
* **Fixed - same batch, different expiry**: migration 0059 had brought back the old "already exists with a different expiry" stop.
  0061 re-applies the 0045 behaviour (the bill's expiry is used and the change is written to the audit log).
* **Fixed - version mismatch**: the software said 99.9 inside while version.json said 100.4.1, causing an extra refresh in every new browser session and a
  permanent "new version published" message in Settings. Both now say 100.5.0. *Remember to change APP_VERSION in assets/js/app-settings.js together with version.json for every release.*
* **Windows desktop app (EXE)** - separate package; runs the bundled site or your hosted address; customer invoice links always use the public address.
* Removed unused leftovers: assets/js/sheet-sync.js, sheet-config.js, integrations/google-sheet (the live Google Sheet sync is GOOGLE_APPS_SCRIPT_PURCHASE_SYNC.gs + google-sheets-config.js).
* Test suite: new flows `page_options_flow.py`, `purchase_batch_flow.py`, `live-0061.test.mjs`; the test server's fixed 15-Dec-2026 batch expiry is now relative to today.

## Notes
* Staff roles (pharmacist, billing, inventory) cannot open Purchases in this software; only Admin / Super Admin and `admin_staff` can.

## Test status (browser + database tests in tests/)
Pass on a clean test database: auth, audit, billing (all), customers, dashboard, day close, dc-notes, delivery, distributors, documents, finance, inventory, medicines,
notes, payment change, purchase Excel import, reports, settings, staff, v98, v99, page options (new), purchase batch (new), migration 0061 (new).
Older tests that still expect behaviour changed earlier (not caused by 100.5): Sales "Summary (month)" and "KPIs compare with yesterday" (Sales cards now follow the selected period),
Expenses "(This Year)" card note (card now shows the selected period), and Purchases "Active Distributors KPI / Record payment: bill fully paid" which fail identically on 100.4.1.
Finance tests now expect "Net Profit (before expenses)" - that is how the card and the Profit & loss window are built.
Not re-run in the final pass: whatsapp, daily_report (text check), initial_stock_units_edit, medicine_movement, returns, home, invoice_view.
