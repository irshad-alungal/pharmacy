# Pallikkal Pharmacy v99.13 — Dashboard Sales Comparison

## Dashboard update
- Rebuilt the **Sales at This Time vs Yesterday** panel to match the supplied screenshot: compact header and toolbar, three summary tiles, paired comparison bars, and a four-metric footer.
- Shows the exact live status line: `Through HH:MM IST · updates every minute`.
- Uses Asia/Kolkata time for day boundaries and comparison cutoffs.
- Refreshes comparison data every 60 seconds while the page is visible; manual refresh is also available. The refresh fetches recent finalized invoices only rather than reloading every dashboard module.
- Added comparison modes (same time / completed-day totals) and selectable reference dates (today through three days ago).
- Added comparisons for bill count and average bill value, absolute and percentage sales change, and target progress.
- Daily target remains branch-local in the current browser/device and can be edited from the compact target metric.
- Added responsive breakpoints for desktop, tablet, and narrow mobile layouts.

## Database
No new SQL migration is required. The change uses existing `sales_invoices` records and current branch access policies.

## Verification
- `assets/js/dashboard.js` passes `node --check`.
- Existing dashboard modules and other application pages are retained.
- Live Supabase/browser interaction should be verified in the deployment environment before production rollout.
