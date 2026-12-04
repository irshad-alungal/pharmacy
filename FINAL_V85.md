# Pallikkal Pharmacy · Version 85 (build 2026-12-05)

## New: Debit / Credit Notes
A new menu item **Debit / Credit Notes** (after Returns) records money adjustments **without returning goods**.
Stock never changes here. Medicines going back still use **Returns** (sales return = credit note, purchase return = debit note).

| Note | Who | Number | Effect |
|---|---|---|---|
| Debit note to distributor | Admin | DN-1, DN-2 … | We owe the distributor less (rate difference, short supply, damage not returned, expiry claim…) |
| Credit note from distributor (received) | Admin | RN-1 … + their note no. | We owe the distributor less (scheme, claim, rate difference…) |
| Debit note from distributor (received) | Admin | RN-… + their note no. | We owe the distributor more (undercharged, freight…) |
| Credit note to customer | Admin + staff | CN-1 … | Customer's dues go down, or money refunded by Cash / UPI |
| Debit note to customer | Admin + staff | DN-… | Customer's dues go up, or money collected by Cash / UPI |

- **Optional bill link:** a purchase bill for distributors, a sales bill for customers. All notes against one bill together cannot exceed that bill's total.
  On the Purchases page, the bill balance includes the notes against that bill.
- **GST:** enter the amount including GST and choose 0 / 5 / 12 / 18 / 28 %. The note shows the taxable value and GST.
- **Walk-in customers:** settle by Cash or UPI, with an optional name printed on the note.
- **Finance:** every note posts a balanced entry in the ledger. It updates distributor balances, customer dues and the day's expected cash
  (Close Day), because cash refunds and collections are counted.
- **Print:** after saving, the note opens for printing on 80 mm or A4 with the logo, GSTIN, drug licence, reason, bill and signature lines.
  Customer notes also carry the thank-you / Instagram / website footer. A WhatsApp button appears when the party has a phone number.
- **Cancel:** Admin only, with a reason. The reverse entry is posted, the note stays as *Cancelled*, and both actions go to the audit log.
- **Staff:** they see and make customer notes only. Distributor notes, amounts in the summary cards and cancelling are Admin only,
  in line with purchase returns and payables.
- **Shortcuts:**
  - Returns page → "Debit / Credit Notes" tab
  - Distributors → ⋯ → Debit / credit note, and View debit / credit notes
  - Customers → ⋯ → Debit / credit note
  - Sales → bill → Credit / debit note
  - Purchases → bill → Debit / credit note
- **Filters:** period, type, status and search (note no., their note no., bill no., party, reason). Export to CSV.

Version 84 (included): Instagram ID and website in the bill footer, and the new address https://pallikkalpharmacy.in.

## Deploy
1. Supabase → SQL Editor: run `database/migrations/0041_footer_social_site_url.sql`, if it isn't run yet, then `0042_debit_credit_notes.sql`. Both are safe to run again.
2. Run `database/diagnostics/verify_final_v85.sql`. Every row should show `true` (rows 39–41 are new).
3. Hostinger → File Manager → `public_html`: upload the contents of the hosting zip and replace all files.
4. The go-live reset script (`database/maintenance/reset_test_data_for_go_live.sql`) also clears notes and restarts their numbering.
