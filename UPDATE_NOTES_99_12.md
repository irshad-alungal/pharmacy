# Pallikkal Pharmacy v99.12 — Dashboard refinement

## Dashboard: Live Sales Performance
- Replaces the plain same-time comparison row with a responsive performance panel.
- Compares final invoice totals up to the current IST minute against yesterday through the same minute.
- Shows percentage and rupee difference, bill counts, average bill value, and last-updated time.
- Adds a configurable daily sales target with progress and remaining amount. The target is saved locally per branch and does not alter financial records.
- Adds manual refresh; automatic dashboard refresh remains once per minute while the page is visible.

## Compatibility
- No database migration is required for this dashboard-only refinement.
- Existing Supabase queries, branch filtering, authentication, and other modules are retained.
