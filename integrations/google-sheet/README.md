# Purchase bills → Google Sheet (5-minute set-up)

What you get: when a purchase bill is posted (for example PO No 102) the sheet receives a new tab **PO No 102**
with the bill's details, laid out like the bill view in the software. Editing the bill, recording a payment or
making a purchase return rewrites the same tab.

## 1 · Add the script to your sheet
1. Open your Google Sheet → **Extensions ▸ Apps Script**.
2. Delete the sample code and paste the whole of `Code.gs` from this folder.
3. Change `SECRET` (line 12) to a secret word of your own, e.g. `pallikkal-2026-xk39`. Keep it private.
   (`SPREADSHEET_ID` is already your sheet.)
4. Press **Save**. Optional check: choose `testLayout` ▸ **Run**, allow the permissions, and a tab "PO No 0" appears — delete it afterwards.

## 2 · Publish it as a Web app
1. **Deploy ▸ New deployment ▸ ⚙ Web app**.
2. *Execute as*: **Me**. *Who has access*: **Anyone**. (The secret word protects it.)
3. **Deploy**, allow permissions, copy the **Web app URL** (ends with `/exec`).
4. Whenever you change `Code.gs` later: **Deploy ▸ Manage deployments ▸ ✎ Edit ▸ Version: New version ▸ Deploy** (the URL stays the same).

## 3 · Tell the software
Open `assets/js/sheet-config.js`, fill the two lines and upload the site again:
```js
export const SHEET_SYNC = { url: 'https://script.google.com/macros/s/…/exec', token: 'pallikkal-2026-xk39' };
```

## 4 · First fill of older bills (once)
Purchases ▸ **Google Sheet** button ▸ **Send bills not in the sheet yet**. New bills after this are sent automatically.

## Good to know
* Only an **Admin** browser can write a tab (costs are hidden from staff). A bill entered by staff is copied the next
  time an admin opens the Purchases page.
* If the internet or Google is down, the bill is kept on that device and sent at the next visit. A bill's page also has
  a **Google Sheet** button to send it again by hand.
* Tabs are rewritten, never duplicated. Do not type into a tab — your typing is replaced when the bill changes.
  Use another tab (for example "Summary") for your own formulas, e.g. `=INDIRECT("'PO No 102'!L20")`.
