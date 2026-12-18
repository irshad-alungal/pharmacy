# PALLIKKAL PHARMACY v100.3 — End Of Day Report

## Included
- Reports page End Of Day Report button and full filter dialog.
- From / To date-time, Cashier, Payment Mode, Card Type, Insurance Company, Insurance Plan, Credit Company, and Include Cancelled / Refunded.
- Summary, Detail, Invoice, and POS Sale Return report types.
- Actual branch-scoped Supabase sale/return records.
- Summary by day: gross sales, discounts, net sales (ex-VAT), cash, card, UPI, credit, insurance, cost, margin, margin %, VAT, and net + VAT.
- Detail rows: bill, member/Rx references, timestamp, cashier, payment allocation, optional card/insurance/credit metadata, cost, margin, VAT.
- Invoice register, POS return register, print and CSV export.
- SQL migration `database/migrations/0060_eod_reporting.sql`.
- SQL verification query `database/diagnostics/verify_0060_eod_reporting.sql`.

## Installation order

1. **Back up the live GitHub repository** and your current Supabase database before deployment.
2. In Supabase Dashboard → SQL Editor, run `database/migrations/0060_eod_reporting.sql` once. This migration is additive: it adds optional columns and a read-only report RPC; it does not delete or rewrite sales, purchase, stock, payment, or customer records.
3. Optionally run `database/diagnostics/verify_0060_eod_reporting.sql`. All six result columns should be `true`.
4. Upload the complete contents of the ZIP's `v52` folder to the same GitHub Pages repository path, preserving folders. Do not upload only `reports.js`; its CSS and version metadata are also updated.
5. Commit/push, wait for GitHub Pages to publish, then open `reports.html` and press Ctrl+Shift+R.
6. Open Reports → End Of Day Report. Select a short test period with known bills and Generate. Check Summary, Detail, Invoice, POS Sale Return, Print and CSV Export.
7. Verify report totals against Sales for the same period before using the report for closing/reconciliation.

## Important data definitions and limitations

- The report uses Asia/Kolkata business dates. The date-time inputs are interpreted as India Standard Time (UTC+05:30).
- `Gross Sale` = invoice subtotal + invoice discount + line discount. `Discount` = invoice discount + line discount. `Net` = invoice total less sale VAT. `Net + VAT` = invoice total.
- Cost is summed from `inventory_sale_allocations.total_cost`; margin = net (excluding VAT) less allocated cost. If a bill has missing FIFO allocations, Cost and Margin are shown blank and `Cost Complete` is No; do not use incomplete margins for accounting.
- Cash, Card, UPI and Credit are the posted payment allocations. They are **not** a physical drawer count. Physical actual cash requires a separately recorded cash-close/count workflow.
- The existing application does not currently capture card type, card last-four, member ID, Rx number, insurance company/plan/amount, or credit company at billing. v100.3 adds safe optional database fields and report filters for those fields. Existing bills will show blank/zero metadata until those values are entered by a future billing metadata workflow or an authorized data correction. No report can infer missing insurance/card/credit-company values.
- Full card numbers must never be stored. Only a last-four value is supported.
- POS Sale Return uses the existing `sales_returns_list(date,date)` function and displays recorded return details.
- The EOD RPC is restricted to authenticated Admin / Super Admin users and the active branch.

## If the report shows an RPC error
- Confirm migration 0060 completed successfully.
- Run the verification SQL.
- Sign out/in to refresh the Supabase session and reload Reports.
- Do not re-run earlier migrations or alter existing sale rows to troubleshoot.
