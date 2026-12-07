# Pallikkal Pharmacy · Version 93 — Billing page redesign

No database change. Upload the hosting zip only.

## 1. The page fits the screen
- **No sideways scrolling.** Every column is always visible: #, Medicine, Batch, Expiry, MRP, Qty, GST, Disc. %, Amount.
- **No page scrolling on laptops and desktops** (1280 × 720 and larger). When a bill has many items, only the item list scrolls, and its column headings stay at the top.
- **More room:**
  - The left menu shrinks to icons on the Billing page. Point at it to open it.
  - The header is one line: title, date and live clock, shop status, delivery status and the buttons. On smaller laptops the buttons show icons only; point at one to see its name.
  - Customer and medicine search share one row.
  - Prescription, Notes, Clear Cart and Save as Hold sit above the list.
  - The Invoice Summary and Payment sit on the right, with Generate Bill always visible.
  - Messages appear as a small pop-up at the bottom. Click one to close it.
- **Shelf:** shown as a green tag under the medicine name, so it no longer needs its own column.
- **Near expiry:** the date shows in amber with a dot.
- **Tablets and phones:** work as before, without sideways scrolling.

## 2. Discount on each row: % or amount
- **Disc. %:** type the discount %. The ₹ saved shows under it.
- **Amount:** type the final amount (for example 17 for an ₹18 item) and press Enter. The discount % is worked out for you.
  - The amount cannot be more than the MRP value.
  - It cannot need more than the maximum discount allowed in Billing Settings.
  - Discounts go in steps of 0.01%. If an amount can't be hit exactly, the closest one is used and the message tells you.
- **All items:** type a % and press Apply to give every item the same discount.

## 3. Discount on the total (for preferred customers)
**Bill discount** in the Invoice Summary:
- **In %:** for example 10. It stays 10% if you add or change items.
- **In ₹:** the amount is kept as typed.
- **Quick buttons:** 5%, 10% and **Round**. Round cuts the paise so the total is a whole rupee.
- **Remove:** press × to remove the bill discount.

Under Grand Total you see **Customer saves ₹… (…%)**: item discounts plus bill discount, compared with MRP. Every change is still saved in the audit log.

## 4. Other new features
- **Keyboard shortcuts:**
  - F2: search medicine
  - F4: customer
  - F7: bill discount
  - F8: save as hold
  - F9 or Ctrl + Enter: generate bill
  - ?: shows the list of shortcuts
- **Quick cash buttons:** for example ₹198 · ₹200 · ₹500 · ₹2,000. One click fills "Cash received" and shows the change to return.
- **Live clock:** shown next to the bill date.
- **Quick bar:** Browse Medicines, Print Last Bill, Medicine Request, Returns, Assistant (now opens in a window) and Shortcuts.
- **Info (i) button:** shows how batches are chosen and what you may edit.

## Install
1. Upload `PALLIKKAL_PHARMACY_v93_hosting_upload.zip` to Hostinger `public_html` (extract, replace files).
2. Press Ctrl + F5 on every billing computer.

No SQL to run. If you haven't run `0048_previous_day_bills.sql` from version 92, run it.

## Tests
- **New billing_fit_flow:** 49 checks, all passing. It covers:
  - no page or sideways scrolling at 1280×720, 1366×768, 1440×900, 1536×864 and 1920×1080
  - the row discount % and amount, saved to the database
  - All items, bill discount % and ₹, Round, quick cash and the shortcuts
  - tablets and phones
- **Full browser test suite:** all 37 suites pass, including billing, sales, returns, bill edits, day close, previous-day bills, phones and tablets.
