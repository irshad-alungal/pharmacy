# PALLIKKAL PHARMACY v100.3

## End Of Day Report
- Dedicated End Of Day Report section and generation dialog in Reports.
- From / To date-time fields interpreted in Asia/Kolkata.
- Cashier, payment mode, card type, insurance company, insurance plan, and credit company filters.
- Optional include cancelled / refunded bills checkbox.
- Summary, Detail, Invoice, and POS Sale Return report types.
- Daily summary table with gross sales, discount, net sales excluding VAT, cash, card, UPI, credit, insurance, cost, margin, margin %, sale VAT, and net + VAT.
- Transaction detail and invoice register with optional member/Rx/card/insurance/credit metadata.
- Print and CSV export.
- Additive Supabase migration 0060 adds report metadata columns and secured EOD RPC.

## Database
Run `database/migrations/0060_eod_reporting.sql` after migration 0059. This migration does not rewrite or delete historical pharmacy transactions.

## Data limitations
The current billing flow does not collect member ID, Rx number, card type/last four, insurance company/plan/amount, or credit company. New nullable/defaulted fields are added for these values, but old transactions will show blanks/zero until the billing workflow or an authorized data-entry process records them. The report never invents these values. Cash/card/UPI/credit totals are posted payment allocations, not physical cash drawer counts.

## Verification performed
- JavaScript syntax check: passed for `assets/js/reports.js`.
- ZIP integrity: checked after packaging.
- Live Supabase RPC execution and browser end-to-end report generation: not run in this environment. Apply migration and verify with known bills before production use.
