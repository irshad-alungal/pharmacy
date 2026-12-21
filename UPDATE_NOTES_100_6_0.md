# Pallikkal Pharmacy 100.6.0 — SPEED release

No database change in this release (0061 from 100.5.0 is still needed once if you have not run it).

## Why it felt slow (measured in a browser on the test database)
1. Every page waited through a chain of start-up calls one after another (profile → role → work-session → settings → data).
2. `.htaccess` told the browser to re-check every script and style file on every page open (about 40 requests per page).
3. A 1 MB Excel library was downloaded in the page head and held the whole page back; Google Fonts and the print stylesheet also blocked the first paint.
4. Some pages asked for independent things one after another (Medicines: four lists in a row; Purchases: orders, then numbers, then bills; Sales: KPIs, then list, then chart).
5. The same Sales summary was requested up to three times; Delivery asked the sign-in server who you are on every open; the Dashboard waited for the daily-backup check.
6. Printing waited a fixed 150 ms and up to 2.5 s for the logo, and the print page was only built after you pressed Print.

## What was changed
* **Start-up**: profile + role + work-session now run together (3 steps → 1) — every page. Billing loads its settings beside its other reads.
* **Waiting chain** (backend calls one after another, before → after): Dashboard 7 → 4, Billing 8 → 4, Sales 9 → 3, Medicines 11 → 6, Inventory 6 → 4, Purchases 8 → 4 (after the last fix), others 1–3 fewer.
* **Caching**: scripts and styles carry the version in their address (`sales.js?v=100.6.0`); the browser keeps them for a day, a new upload downloads at once.
  `tools/stamp-version.mjs` does this — **run `node tools/stamp-version.mjs` after every change of version.json** (it also lists each page's scripts so the first visit fetches them in parallel).
* **Not blocking any more**: Excel library (`async`), Google Fonts, print stylesheet.
* **Repeated reads**: identical reads asked at the same moment go to the database once; Sales no longer asks for today's summary twice.
* **Dashboard**: the backup check/daily backup runs in the background; its notice appears when ready.
* **Printing**: the print page is prepared while a bill is on screen, so **Print opens the printer window at once** (measured: within 120 ms of the click, also for a second print and after changing to A4). Customer statements, purchase print, medicine labels, report PDFs and the image viewer no longer wait 100–300 ms.

## Tests (tests/)
New: `print_speed_flow.py` (7 checks). Passing on a clean test database after the changes: dashboard, delivery, documents, notes, medicines, auto-update, page options, purchase batch, purchase edit, Excel purchase import, settings, billing, billing entry, auth, finance.
Unchanged from 100.4.1 (fail the same way there): Purchases (3 checks), Sales (2 checks), Returns (2 checks), Expenses (This Year note).

## Good to know
* If an upload ever seems not to show: Ctrl + Shift + R once. Because HTML pages are always re-checked, a normal upload shows on the next page open.
* Keep `APP_VERSION` (assets/js/app-settings.js) equal to `version.json`, then run the stamp tool.
