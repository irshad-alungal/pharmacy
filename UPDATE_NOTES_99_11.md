# Pallikkal Pharmacy v99.11 — Update notes

## Changes
- Dashboard: adds a same-time-of-day sales comparison. It sums final sales invoices up to the current India Standard Time minute and compares them with yesterday through the same minute. The display refreshes every minute; the dashboard data refreshes every 60 seconds.
- Finance: net profit is now net sales minus FIFO cost of medicines sold. Expenses remain visible in their own reporting areas but are excluded from net profit and profit margin, including the Profit & Loss view and monthly profit summaries.
- Expenses: the Add Expense category “+” button now opens the in-app category manager rather than relying on a browser prompt. The Expenses page ensures the standard “Tea / Food” category exists using the existing standard-category RPC.
- Daily Report: the Daily Expenses section lists each category that had posted expenses that day, rather than combining them into the five report-line headings. The individual category rows feed the screen, PDF and print report.

## Database
No new SQL migration is introduced by this update. The existing `0058_daily_sales_expense_report.sql` migration must already be applied because the Expenses page and Daily Report use its `expense_standard_categories_add`, `expense_heads_list`, and `daily_report` RPCs. If it has not been applied, execute the existing file:
`database/migrations/0058_daily_sales_expense_report.sql`

Do not execute it again if it has already been applied successfully. The Tea / Food category is added on demand by the application through the existing RPC; no manual INSERT is required.
