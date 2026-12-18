# PALLIKKAL PHARMACY v100.3.2 — Reports UX update

## Changes
- The date range, Daily Report, Generate Report, Download full report, Export, and End Of Day Report actions are placed in one compact row on desktop.
- Generating an EOD report opens a separate browser tab. The report fills the available page width and includes Print, Export CSV, and Close tab actions.
- EOD table columns use fixed layout and wrapped content to avoid horizontal scrolling. On small screens, rows become labelled stacked records.
- The original Supabase query, filters, summary/detail/invoice/return calculations, and CSV export handler are reused.

## Install
1. Back up your current GitHub repository.
2. Extract this ZIP.
3. Upload the contents of `pharmacy-main/` into the matching root of your existing `pharmacy` repository, preserving folder structure.
4. Commit and push.
5. Wait for GitHub Pages deployment, then open Reports and hard-refresh with Ctrl+Shift+R.
6. Allow pop-ups for `irshad-alungal.github.io` so the EOD report can open in a new tab.

## Database
No new SQL migration is required for this layout and report-window change. The EOD reporting SQL migration 0060 must already be applied for actual report data.

## Validation
- JavaScript syntax check: passed.
- Exactly one `openEod` button and one click handler: verified.
- Live GitHub Pages / Supabase execution: not run from this build environment.
