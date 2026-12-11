# Version 98.0 — Batch search, medicine card, A4 PDF of all bills, image viewer, View button, new windows, shortcuts, period filters, full report

**No new SQL.** Everything uses database functions that already exist (migrations up to 0051 must be run, as before).
Upload the hosting zip; open browsers update themselves (v96.1 auto-update).

## 1 · Billing: search by batch number
- **Where:** the medicine box ("Type medicine name, brand, batch no. or barcode").
- **How it matches:** a batch number is found when typed in full or in part. Hyphens and spaces can be left out: `D-C`, `dc` and `D C` all find batch **D-C**.
- **What the result shows:** the batch, its expiry and the stock in that batch.
- **On Enter:**
  - The medicine is added and **that batch is used**.
  - Choosing a batch is a "batch override", so it needs the `sales.batch_override` permission. The admin has it.
  - For staff without the permission, the earliest-expiry batch is used, with a clear message saying so.
- **Expired or blocked batches** are still shown, marked as such, and are not billed.
- Name, brand and barcode search work as before.

## 2 · Billing 👁 (view icon on a row): medicine card + purchase details
- **On top, one compact card:**
  - Photo, with any extra photos as thumbnails. Clicking a photo opens the zoom viewer.
  - Name, brand, manufacturer and generic name.
  - Tags: form, category, Rx, discount and stock status.
  - Tiles: the MRP of the batch being billed, selling price, GST, stock, next expiry, and the quantity in this bill with its batches.
  - The details grid, and the batches in store, with the billed batch marked.
- **Below the card:** the purchase details as before (distributor, bill, PO No., date, row, qty, rate, discount, GST, cost, margin, Open bill).
- The whole dialog scrolls up and down only, never sideways.

## 3 · All Bills of the Day: download as A4 PDF
- New button: **⬇ Download PDF (A4)**, next to Print all bills.
- It follows the chosen layout:
  - **Full bills:** every bill with its items, one after another, with page breaks.
  - **Short list:** one line per bill.
- The day summary is included when ticked (admin).
- Every page carries page numbers. The file name is `All-bills-YYYY-MM-DD-A4.pdf`.

## 4 · Image viewer (photos, purchase bills, receipts, doctor sheets, documents)
- **Opens for:**
  - medicine photos: the Medicines list panel, the View pop-up, Billing 👁, and Manage photos;
  - purchase bill pictures: all pages together, with next and previous;
  - expense receipts, doctor sheets, and pictures in Documents.
- **Zoom:** + / − buttons, the mouse wheel at the pointer, two-finger pinch, double-click, fit to screen, and 100%.
- **Move:** drag the picture.
- **Rotate and flip:** rotate left or right by 90°, or flip.
- **"Darken faded text"** makes faded thermal bills readable.
- **Other actions:** previous / next with thumbnails, download, print (exactly as shown, rotated), open in a new tab, and full screen.
- **Keys:** `+` `−` `0` `1` `R` `Shift+R` `F` `E` `←` `→` `D` `P` `Esc`.

## 5 · Medicines: View button + new details pop-up
- Every row has a green 👁 **View** button next to the ⋯ Actions button.
- The list never scrolls sideways:
  - On narrower screens, Brand and Category move under the medicine name.
  - The column headers now hide together with their cells. This fixes an older misalignment.
- **The View pop-up has been redesigned:**
  - The medicine card (photos with zoom, prices, stock, every detail, batches).
  - Quick actions: Edit, Update stock, History, Photos, Cost history (admin), Print label, Duplicate, and Alternatives.
  - ‹ › buttons (or the ← → keys) step through the medicines in the list.

## 6 · New windows and the purchase list order
- **New Purchase opens in a new window,** with the bill form already open. A sale can be made in the first window meanwhile.
  - When the bill is saved there, the first window's list refreshes by itself.
  - The ▾ menu also has "Supplier bill — in this window".
- **Right-click anywhere** opens a quick menu:
  - Add new window, New billing window, New purchase bill window.
  - Open link in new window, View image (zoom / rotate), Copy.
  - Search on this page, Back, Forward, Reload, Print, and Keyboard shortcuts.
  - Typing boxes keep the browser menu (copy / paste). **Shift + right-click** always opens the browser menu.
- **Purchase list order:** by PO No., with **the first PO at the top and the latest at the bottom**.
  - A selector at the bottom of the list also offers "latest first" or "latest entered first". The choice is remembered.

## 7 · Keyboard shortcuts (F1 or Ctrl+/ shows them all; right-click → Keyboard shortcuts)
- **Billing:**

  | Keys | Action |
  |---|---|
  | **Ctrl+P** | Saves the bill and prints it. If a bill is open, it prints that bill again. With no items, it prints the last bill. |
  | Ctrl+F | Medicine search |
  | Alt+1…5 | Cash / UPI / Card / Credit / Split |
  | F3 | 👁 of the last item |
  | F10 | Held bills |
  | Ctrl+B | All bills of the day |
  | Ctrl+Delete | Clear the bill |

  The old keys still work: F2, F4, F6, F7, F8, F9 and Ctrl+Enter.
- **Everywhere:**

  | Keys | Action |
  |---|---|
  | Ctrl+F | The page's own search |
  | Ctrl+K | Search everything |
  | Ctrl+P | Print the open bill, or the page |
  | Alt+N | This page in a new window |
  | Alt+Shift+B / Alt+Shift+P | New billing / purchase window |
  | Insert | The page's main add button |
  | Ctrl+S | Save the open form |
  | Ctrl+E | Export |
  | Alt+PageDown / Alt+PageUp | Next / previous list page |
  | F1 | The shortcut list |

- **Go to a page with Alt + letter:**
  - Dashboard **H** · Billing **B** · Medicines **M** · Inventory **I** · Purchases **P** · Sales **S** · Returns **R**
  - Customers **C** · Expenses **X** · Finance **A** · Reports **O** · Distributors **T**
- After printing, the keyboard comes back to the page, so shortcuts keep working.

## 8 · Period filter on Dashboard, Sales, Purchases, Returns, Expenses, Finance (and Reports)
- **One bar, the same on every page:** Today · This Week (from Monday) · This Month · This Year · All Time · Custom date (from / to → Apply).
- The bar shows the dates of the chosen period. The page's own period menu stays in step with it.
- **What follows the period on each page:**

  | Page | What changes |
  |---|---|
  | Dashboard | The six money cards: sales, bills, purchases, sales returns, purchase returns and expenses. Each card shows the period, the average per day / per bill, and a comparison with the period before. Stock and deliveries stay "now". |
  | Finance | Income, expenses, net profit and margin cards (compared with the period before), expense by category, the summary and the transactions. |
  | Sales / Returns / Expenses / Purchases | The list, the totals and the title. |
  | Reports | The overview, charts and quick reports. |

- **All Time** starts at the shop's first record. Long periods are fetched in pieces, because some database lists accept at most 400 days.

## 9 · Reports: full report download + 7 new reports
- **Download full report** (header button, or Export → Full report):
  - Choose the period and Excel or PDF, and tick the reports to include (all are ticked by default).
  - **Excel:** a Summary sheet (contents with row counts), an Overview sheet, then **one sheet per report**, with totals, filters and frozen headers.
  - **PDF:** a contents page, the overview, then every report on its own pages, with page numbers.
  - Reports a role may not see are listed as "not included" with the reason. Nothing breaks.
- **New reports**, built from existing data:
  - Payment methods (day-wise): cash, UPI, card and credit.
  - Staff-wise sales.
  - Sales by hour of the day.
  - Customer dues (receivable now).
  - Distributor payables (we owe now).
  - Low stock / reorder list ("to order" quantity).
  - Daily cash book.
- "All Time" was added to the Reports period choices.

## Files
- **New:**
  - `assets/js/global-ui.js`: image viewer, right-click menu and shortcuts, loaded on every staff page by `navigation.js`.
  - `assets/js/med-card.js`: the medicine card.
  - `assets/js/period-bar.js`: the period filter.
- **Changed:**
  - **Billing and bills:** `billing.js`, `invoice.js` (A4 day-bills PDF, auto print, focus after print), `day-close.js`.
  - **Medicines:** `medicines.js`.
  - **Purchases:** `purchases.js`.
  - **Pages with the period filter:** `sales.js`, `returns.js`, `expenses.js`, `finance.js`, `dashboard.js`.
  - **Reports:** `reports.js`, `report-defs.js`, `export.js` (sections for the full report).
  - **Photos and files:** `customers.js` and `expenses.js` (pictures open in the viewer).
  - **Shell:** `navigation.js`.
  - **CSS:** `billing-pos.css`, `medicines-pos.css`, `reports-pos.css`, `dashboard.css`.
- **Tests:**
  - New: `tests/e2e/v98_flow.py` (79 checks).
  - The test harness gives picture files a real image, so the viewer can be tested.
  - Vendor copies of jsPDF and ExcelJS were added for offline tests.
