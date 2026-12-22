# Pallikkal Pharmacy 100.7.0 — LIVE UPDATES on every page

## Run once (Supabase → SQL Editor)
`database/migrations/0062_live_updates_realtime.sql` — puts the tables the pages show into the `supabase_realtime` publication (safe to run twice; the last query lists every table with `live = true`).
Make sure **Database → Replication / Realtime** is on for the project (it is on by default). If you skip this the software still updates by itself every 20 seconds (badge **Auto 20s**); after it, the badge says **Live** and changes show within about a second.

## What you saw in the screenshot, and why
Pages first showed the saved copy of the last visit and then loaded the new figures once; the "Sales at this time vs yesterday" panel had its own 1-minute timer.
So the panel (₹2,333.21 · 19 bills) and the cards under it (₹2,311 · 18 orders) were loaded at different moments. Nothing re-asked the database when a bill was saved afterwards, so you had to press refresh.

## What happens now (all pages)
* The database announces a change (bill, payment, return, purchase, expense, stock, customer, delivery, note, … from any computer — or a value you edit directly in Supabase) → the page reloads **all** of its own data together after about 0.7 s: cards, charts, panels, lists.
  One bill is several rows, so a burst of messages causes one reload (never more often than every 2.5 s).
* Dashboard: cards + "this time vs yesterday" panel reload together. Sales: KPI cards + list + chart + summary together. Finance: the tab you are on. Billing: stock, prices, held bills, shop status and delivery staff update quietly (the cart is never touched).
  Delivery, DC notes, Notes, WhatsApp, Audit logs, Medicines, Inventory, Customers, Returns, Purchases, Distributors, Expenses, Reports, Documents and Staff reload their own data.
* It never interrupts you: nothing reloads while a pop-up is open or you are typing in a form field; it waits and catches up as soon as you finish. A hidden tab updates when you come back to it.
* If the live connection drops, the page asks again every 20 s and reconnects by itself. A slow 5-minute safety check runs even while live.
* Badge bottom-left: **● Live** / **⟳ Auto 20s** / **○ Offline**. Settings does not auto-reload (you may be editing).

## Technical
`assets/js/live-updates.js` (new) · `instant-cache.js` registers every page that uses `instantLoad` · explicit registration in dashboard, sales, finance, delivery, dc-notes, notes, whatsapp, audit-logs, billing.
Tables per page are listed at the top of live-updates.js — add a table there **and** to migration 0062 if you add a new one.
After changing version.json run `node tools/stamp-version.mjs`.

## Tests
New: `live_updates_flow.py` (16 checks: both paths, pop-up deferral, burst handling), `live-0062.test.mjs` (migration). Mock client gained an optional fake live channel (`localStorage.e2e_realtime=1`).
